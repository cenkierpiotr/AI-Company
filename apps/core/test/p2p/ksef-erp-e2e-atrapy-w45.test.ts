import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeKsefExportServer, KsefApiSource, KsefExportRunner, SlidingWindowLimiter, formatIsoUtc, type FakeExportInvoice } from '@acos/ksef-read';
import { ManualClock, createErpAdapter, rateLimitedFetch, RateLimiterRegistry, seededRandom, type FetchLike } from '@acos/erp-adapter';
import { DEFAULT_EXPORT_CONFIG, KsefExportService, WINDOW_CLOSED, inWorkWindow } from '../../src/p2p/ksef-export/service.js';
import { InMemoryKsefExportStore } from '../../src/p2p/ksef-export/store.js';
import { ErpImportService } from '../../src/p2p/erp-import/service.js';
import { CLAIM_TTL_MS, InMemoryErpImportStore, PgErpImportStore } from '../../src/p2p/erp-import/store.js';

// Fala 45 pkt 4: KSeF i ERP na atrapach (prawdziwy runner KSeF + FakeKsefExportServer, prawdziwy adapter ERP + atrapa HTTP), bez bazy.
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const DAY = 86_400_000;
const MIN = 60_000;

// 2026-12-02 17:29Z = 18:29 w Warszawie (zima), minute przed koncem okna pracy 18:30.
const NEAR_CLOSE = Date.parse('2026-12-02T17:29:00Z');

const invAt = (n: number, ms: number): FakeExportInvoice => ({
  ksefNumber: `5260001246-20261201-${String(n).padStart(6, '0')}AB-CD`,
  xml: `<Faktura>${n}</Faktura>`,
  permanentStorageDate: formatIsoUtc(ms),
});

function ksef(startMs: number, inv: FakeExportInvoice[], serverOpts: ConstructorParameters<typeof FakeKsefExportServer>[2] = {}, hooks: { onDownload?: (clock: FakeClock) => void } = {}) {
  const clock = new FakeClock(new Date(startMs));
  const server = new FakeKsefExportServer(privateKey, inv, serverOpts);
  const sleep = async (ms: number): Promise<void> => void clock.advance(ms);
  const api = new KsefApiSource({ transport: server, contextNip: '5260001246', ksefToken: 'syntetyczny-token', encrypt: () => 'enc', now: () => clock.now(), sleep });
  const limiter = new SlidingWindowLimiter({ nowMs: () => clock.nowMs(), sleep });
  const download = async (url: string): Promise<Buffer> => {
    hooks.onDownload?.(clock);
    return server.download(url);
  };
  const runner = new KsefExportRunner({ api, limiter, mfPublic: publicKey, download, sleep, pollIntervalMs: 1 });
  const store = new InMemoryKsefExportStore();
  const errors: unknown[] = [];
  const mk = (config = DEFAULT_EXPORT_CONFIG) => new KsefExportService({ clock, store, runner: async () => runner, config, onError: (e) => errors.push(e) });
  return { clock, server, store, errors, mk, service: mk() };
}

describe('KSeF eksport na atrapie MF: okno pracy 07:00-18:30', () => {
  it('przejscie przez granice okna w trakcie biegu: pierwsze okno zapisane, HWM nie wykracza za nie, nastepny dzien nadrabia reszte bez dziur i duplikatow', async () => {
    // Trzy okna po 100 dni (lookback 250 dni => 3 okna); po jednej fakturze w kazdym.
    const inv = [invAt(1, NEAR_CLOSE - 240 * DAY), invAt(2, NEAR_CLOSE - 140 * DAY), invAt(3, NEAR_CLOSE - 40 * DAY)];
    // Pobranie pierwszej paczki "trwa" 3 minuty: zegar przekracza 18:30.
    let advanced = false;
    const s = ksef(NEAR_CLOSE, inv, {}, { onDownload: (c) => { if (!advanced) { advanced = true; c.advance(3 * MIN); } } });
    const svc = s.mk({ ...DEFAULT_EXPORT_CONFIG, initialLookbackDays: 250, maxTasksPerRun: 5 });
    const out = await svc.runOnce();
    if (out.kind !== 'done') throw new Error('oczekiwano done');
    expect(inWorkWindow(s.clock.nowMs())).toBe(false);
    expect(out.run).toMatchObject({ status: 'ok', exports: 1, fetched: 1, imported: 1 });
    expect(Date.parse(out.run.windowTo)).toBe(Date.parse(out.run.windowFrom) + 100 * DAY);
    expect([...s.store.invoices.keys()]).toEqual([inv[0]!.ksefNumber]);
    const hwm = await s.store.lastSuccessfulTo();
    expect(hwm).toBe(out.run.windowTo);

    // Dzien pozniej: wznowienie od HWM (z zakladka), brak dziur: lacznie trzy faktury, kazda raz.
    s.clock.set(new Date('2026-12-03T09:00:00Z'));
    const out2 = await svc.runOnce();
    if (out2.kind !== 'done') throw new Error('oczekiwano done');
    expect(Date.parse(out2.run.windowFrom)).toBe(Date.parse(hwm!) - DEFAULT_EXPORT_CONFIG.overlapMs);
    expect(out2.run.status).toBe('ok');
    expect(s.store.invoices.size).toBe(3);
    expect([...s.store.invoices.keys()].sort()).toEqual(inv.map((i) => i.ksefNumber));
  });

  it('start poza oknem pracy: zero zapytan do MF, bieg failed/WINDOW_CLOSED, brak HWM', async () => {
    const s = ksef(Date.parse('2026-12-02T17:31:00Z'), [invAt(1, NEAR_CLOSE - DAY)]); // 18:31 Warszawa
    const out = await s.service.runOnce();
    if (out.kind !== 'done') throw new Error('oczekiwano done');
    expect(out.run).toMatchObject({ status: 'failed', errorCode: WINDOW_CLOSED, exports: 0 });
    expect(s.server.requests.filter((r) => r.path.includes('/exports'))).toHaveLength(0);
    expect(await s.store.lastSuccessfulTo()).toBeNull();
  });

  it('kontynuacja po obcietej paczce: 5 faktur przy limicie 2 na paczke trafia w calosci, bez duplikatow i z licznikiem kontynuacji', async () => {
    const base = Date.parse('2026-12-02T09:00:00Z') - 10 * DAY;
    const inv = Array.from({ length: 5 }, (_, i) => invAt(i + 1, base + i * 3_600_000));
    const s = ksef(Date.parse('2026-12-02T09:00:00Z'), inv, { maxInvoicesPerPackage: 2 });
    const out = await s.service.runOnce();
    if (out.kind !== 'done') throw new Error('oczekiwano done');
    expect(out.run).toMatchObject({ status: 'ok', imported: 5 });
    expect(out.run.exports).toBeGreaterThan(1); // wiecej niz jedna paczka
    expect(s.store.invoices.size).toBe(5);
    // Powtorny bieg (zakladka HWM) widzi te same faktury, ale nic nie dubluje.
    s.clock.advance(MIN * 5);
    const again = await s.service.runOnce();
    if (again.kind !== 'done') throw new Error('oczekiwano done');
    expect(s.store.invoices.size).toBe(5);
    expect(again.run.imported).toBe(0);
  });

  it('uszkodzona paczka (zly skrot czesci): bieg failed, zero zapisu, HWM bez zmian, kolejny bieg po naprawie przechodzi', async () => {
    const inv = [invAt(1, Date.parse('2026-12-02T09:00:00Z') - DAY)];
    const bad = ksef(Date.parse('2026-12-02T09:00:00Z'), inv, { corruptFirstPart: true });
    const out = await bad.service.runOnce();
    if (out.kind !== 'done') throw new Error('oczekiwano done');
    expect(out.run.status).toBe('failed');
    expect(bad.store.invoices.size).toBe(0);
    expect(await bad.store.lastSuccessfulTo()).toBeNull();
    const good = ksef(Date.parse('2026-12-02T09:00:00Z'), inv);
    const ok = await good.service.runOnce();
    if (ok.kind !== 'done') throw new Error('oczekiwano done');
    expect(ok.run).toMatchObject({ status: 'ok', imported: 1 });
  });

  it('rownolegly start dwoch instancji na wspolnym magazynie: dokladnie jeden bieg running, drugi pomija', async () => {
    const s = ksef(Date.parse('2026-12-02T09:00:00Z'), [invAt(1, Date.parse('2026-12-02T09:00:00Z') - DAY)]);
    const a = s.mk();
    const b = s.mk();
    const res = await Promise.all([a.runOnce(), b.runOnce(), a.runOnce(), b.runOnce()]);
    expect(res.filter((r) => r.kind === 'done')).toHaveLength(1);
    expect(res.filter((r) => r.kind === 'skipped')).toHaveLength(3);
    expect(s.store.runs.size).toBe(1);
    expect(s.store.invoices.size).toBe(1);
  });
});

// ---- ERP ----

const T0 = Date.parse('2026-12-02T09:00:00Z');
type Handler = (url: URL) => { status: number; body: unknown };
function fakeServer(handler: Handler): FetchLike {
  return (url) => {
    const r = handler(new URL(url));
    return Promise.resolve({ ok: r.status >= 200 && r.status < 300, status: r.status, json: () => Promise.resolve(r.body) });
  };
}
const goodPo = (n: string) => ({ number: n, issue_date: '2026-12-02', currency: 'PLN', positions: [{ code: 'A', quantity: '1', price_net: '1.00' }] });
const brokenPo = { number: 'FZ BAD', issue_date: '2026-12-02', currency: 'PLN', positions: [{ code: 'A', quantity: 'nie-liczba', price_net: '1.00' }] };

function erp(handler: Handler, store: InMemoryErpImportStore = new InMemoryErpImportStore()) {
  const clock = new FakeClock(new Date(T0));
  const pipelineClock = new ManualClock(1_000_000);
  const limiter = new RateLimiterRegistry(pipelineClock).for('fakturownia');
  const adapter = async () => createErpAdapter({ config: { provider: 'fakturownia', subdomain: 'firma' }, env: { ERP_FAKTUROWNIA_TOKEN: 't' }, fetch: rateLimitedFetch(fakeServer(handler), limiter) });
  const service = new ErpImportService({ clock, store, provider: 'fakturownia', adapter, pipelineClock, random: seededRandom(3) });
  return { clock, store, service };
}

describe('Import ERP na atrapie: uszkodzony rekord', () => {
  const handler = (pos: unknown[]): Handler => (u) => ({ status: 200, body: u.searchParams.get('page') === '1' ? (u.pathname === '/invoices.json' ? pos : []) : [] });

  it('jeden uszkodzony rekord nie blokuje reszty (ADR-0022 A): poprawne zapisane, uszkodzony w kwarantannie, bieg ok z licznikiem, HWM przesuniety', async () => {
    const e = erp(handler([goodPo('FZ 1'), brokenPo, goodPo('FZ 2')]));
    const out = await e.service.runOnce();
    if (out.kind !== 'done') throw new Error('oczekiwano done');
    expect(out.run).toMatchObject({ status: 'ok', imported: 2, failures: 0, quarantined: 1, errorCode: null });
    expect([...e.store.documents.keys()].sort()).toEqual(['fakturownia:purchase_order:FZ_1', 'fakturownia:purchase_order:FZ_2']);
    expect(e.store.quarantineRows.size).toBe(1);
    expect(await e.store.lastSuccessfulStart('fakturownia')).toBe(formatIsoUtc(T0)); // bieg ok przesuwa HWM mimo zlego rekordu
  });

  it('po naprawie rekordu w ERP kolejny bieg dociaga go bez duplikatow reszty', async () => {
    const store = new InMemoryErpImportStore();
    const first = erp(handler([goodPo('FZ 1'), brokenPo]), store);
    await first.service.runOnce();
    expect(store.documents.size).toBe(1);
    const second = erp(handler([goodPo('FZ 1'), { ...brokenPo, positions: [{ code: 'A', quantity: '2', price_net: '1.00' }] }]), store);
    second.clock.advance(MIN * 10);
    const out = await second.service.runOnce();
    if (out.kind !== 'done') throw new Error('oczekiwano done');
    expect(out.run).toMatchObject({ status: 'ok', imported: 1, duplicates: 1, failures: 0 });
    expect(store.documents.size).toBe(2);
  });

  it('rownolegly start dwoch instancji na wspolnym magazynie: jeden bieg running', async () => {
    const store = new InMemoryErpImportStore();
    const a = erp(handler([goodPo('FZ 1')]), store);
    const b = erp(handler([goodPo('FZ 1')]), store);
    const res = await Promise.all(Array.from({ length: 6 }, (_, i) => (i % 2 ? a : b).service.runOnce()));
    expect(res.filter((r) => r.kind === 'done')).toHaveLength(1);
    expect(store.runs.size).toBe(1);
    expect(store.documents.size).toBe(1);
  });
});

// Atrapa Postgresa dla claimow: tylko tabela erp_import_claims i erp_import_documents (semantyka CLAIM_SQL).
function claimDb() {
  const claims = new Map<string, string>();
  const docs = new Set<string>();
  return {
    claims,
    docs,
    db: {
      query: async (text: string, params?: unknown[]) => {
        if (text.includes('INSERT INTO erp_import_claims')) {
          const [k, at, staleBefore] = params as [string, string, string];
          if (docs.has(k)) return { rows: [] };
          const cur = claims.get(k);
          if (cur !== undefined && !(cur < staleBefore)) return { rows: [] };
          claims.set(k, at);
          return { rows: [{ external_key: k }] };
        }
        if (text.includes('DELETE FROM erp_import_claims')) {
          const [k, at] = params as [string, string];
          if (claims.get(k) === at) claims.delete(k);
          return { rows: [] };
        }
        return { rows: [] };
      },
    },
  };
}

describe('claim ERP z TTL 15 min (atrapa Pg)', () => {
  const KEY = 'fakturownia:purchase_order:FZ_1';
  it('TTL = 15 minut', () => expect(CLAIM_TTL_MS).toBe(15 * MIN));

  it('porzucony claim blokuje do 15 min, potem inna instancja go przejmuje; spozniony release pierwszej instancji nie kasuje cudzego claimu', async () => {
    const d = claimDb();
    let now = T0;
    const a = new PgErpImportStore(d.db, () => now).keys();
    const b = new PgErpImportStore(d.db, () => now).keys();
    expect(await a.claim!(KEY)).toBe(true); // instancja A pada bez release
    now = T0 + 14 * MIN + 59_000;
    expect(await b.claim!(KEY)).toBe(false);
    now = T0 + 15 * MIN + 1000;
    expect(await b.claim!(KEY)).toBe(true);
    await a.release!(KEY); // A budzi sie po TTL i zwalnia swoj (dawny) claim
    expect(d.claims.has(KEY)).toBe(true); // claim B nietkniety
    now += MIN;
    expect(await new PgErpImportStore(d.db, () => now).keys().claim!(KEY)).toBe(false);
    await b.release!(KEY);
    expect(d.claims.has(KEY)).toBe(false);
  });

  it('klucz z zapisanym dokumentem nie jest claimowany nawet po TTL', async () => {
    const d = claimDb();
    d.docs.add(KEY);
    expect(await new PgErpImportStore(d.db, () => T0 + 60 * MIN).keys().claim!(KEY)).toBe(false);
  });

  it('InMemory tryStartRun: rownolegle starty daja dokladnie jeden bieg running (jak w KSeF)', async () => {
    const store = new InMemoryErpImportStore();
    const r = { provider: 'fakturownia' as const, since: '2026-12-01T00:00:00.000Z', startedAt: '2026-12-04T10:00:00.000Z' };
    const ids = await Promise.all(Array.from({ length: 8 }, () => store.tryStartRun(r, '2026-12-04T08:00:00.000Z')));
    expect(ids.filter((x) => x !== null)).toHaveLength(1);
    expect([...store.runs.values()].filter((x) => x.status === 'running')).toHaveLength(1);
  });
});
