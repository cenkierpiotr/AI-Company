import { describe, expect, it } from 'vitest';
import { IntegrationMetrics } from '../../src/metrics/integration-metrics.js';
import { FakeClock } from '@acos/testing';
import { ManualClock, createErpAdapter, rateLimitedFetch, RateLimiterRegistry, seededRandom, type FetchLike } from '@acos/erp-adapter';
import { formatIsoUtc } from '@acos/ksef-read';
import { buildApp } from '../../src/app.js';
import { ErpImportLoop, ErpImportService, STALE_RUN_MS } from '../../src/p2p/erp-import/service.js';
import { InMemoryErpImportStore, PgErpImportStore } from '../../src/p2p/erp-import/store.js';
import { registerErpImportRoutes } from '../../src/p2p/erp-import/routes.js';
import { createErpImport, isErpImportEnabled, parseErpImportConfig } from '../../src/p2p/erp-import/wire.js';

const T0 = Date.parse('2026-12-02T09:00:00Z');

type Handler = (url: URL) => { status: number; body: unknown } | 'throw';
// Fake serwer HTTP Fakturowni: skryptowane odpowiedzi, licznik wywolan.
function fakeServer(handler: Handler): { fetch: FetchLike; urls: string[] } {
  const urls: string[] = [];
  const fetch: FetchLike = (url) => {
    urls.push(url);
    const r = handler(new URL(url));
    if (r === 'throw') return Promise.reject(new TypeError('network'));
    return Promise.resolve({ ok: r.status >= 200 && r.status < 300, status: r.status, json: () => Promise.resolve(r.body) });
  };
  return { fetch, urls };
}

const okHandler: Handler = (u) =>
  u.pathname === '/invoices.json'
    ? { status: 200, body: u.searchParams.get('page') === '1' ? [{ number: 'FZ 1', issue_date: '2026-12-02', currency: 'PLN', positions: [{ code: 'A', quantity: '1', price_net: '1.00' }] }, { number: 'FZ 2', issue_date: '2026-12-02', currency: 'PLN', positions: [{ code: 'B', quantity: '2', price_net: '2.00' }] }] : [] }
    : { status: 200, body: u.searchParams.get('page') === '1' ? [{ number: 'PZ 1', issue_date: '2026-12-02', oid: 'FZ 1', warehouse_actions: [{ product_code: 'A', quantity: '1' }] }] : [] };

function setup(handler: Handler = okHandler) {
  const clock = new FakeClock(new Date(T0));
  const pipelineClock = new ManualClock(1_000_000);
  const server = fakeServer(handler);
  const limiter = new RateLimiterRegistry(pipelineClock).for('fakturownia');
  const adapter = async () => createErpAdapter({ config: { provider: 'fakturownia', subdomain: 'firma' }, env: { ERP_FAKTUROWNIA_TOKEN: 't' }, fetch: rateLimitedFetch(server.fetch, limiter) });
  const store = new InMemoryErpImportStore();
  const errors: unknown[] = [];
  const service = new ErpImportService({ clock, store, provider: 'fakturownia', adapter, pipelineClock, random: seededRandom(7), onError: (e) => errors.push(e) });
  return { clock, server, store, service, errors, adapter, pipelineClock };
}

describe('ErpImportService', () => {
  it('pierwszy bieg: okno od lookback, zapis PO i PZ, HWM', async () => {
    const s = setup();
    const out = await s.service.runOnce();
    if (out.kind !== 'done') throw new Error('oczekiwano done');
    expect(out.run).toMatchObject({ status: 'ok', fetched: 3, imported: 3, duplicates: 0, failures: 0, since: formatIsoUtc(T0 - 30 * 86_400_000), startedAt: formatIsoUtc(T0) });
    expect(s.store.documents.size).toBe(3);
    expect([...s.store.documents.keys()].sort()).toEqual(['fakturownia:goods_receipt:PZ_1', 'fakturownia:purchase_order:FZ_1', 'fakturownia:purchase_order:FZ_2']);
    expect(await s.store.lastSuccessfulStart('fakturownia')).toBe(formatIsoUtc(T0));
  });

  it('drugi bieg: okno od HWM z zakladka, duplikaty pomijane (idempotencja)', async () => {
    const s = setup();
    await s.service.runOnce();
    s.clock.advance(3_600_000);
    const out = await s.service.runOnce();
    if (out.kind !== 'done') throw new Error('oczekiwano done');
    expect(out.run.since).toBe(formatIsoUtc(T0 - 3_600_000));
    expect(out.run).toMatchObject({ status: 'ok', imported: 0, duplicates: 3 });
    expect(s.store.documents.size).toBe(3);
  });

  it('blad serwera ERP: bieg failed, HWM bez zmian, ponowienia policzone', async () => {
    const s = setup(() => ({ status: 500, body: {} }));
    const out = await s.service.runOnce();
    if (out.kind !== 'done') throw new Error('oczekiwano done');
    expect(out.run).toMatchObject({ status: 'failed', errorCode: 'IMPORT_FAILED', imported: 0 });
    expect(out.run.retries).toBeGreaterThan(0);
    expect(await s.store.lastSuccessfulStart('fakturownia')).toBeNull();
  });

  it('wyjatek fabryki adaptera: bieg failed z kodem, onError wolany', async () => {
    const s = setup();
    const bad = new ErpImportService({ clock: s.clock, store: s.store, provider: 'fakturownia', adapter: async () => { throw new Error('brak tokenu'); }, pipelineClock: s.pipelineClock, random: seededRandom(1), onError: (e) => s.errors.push(e) });
    const out = await bad.runOnce();
    if (out.kind !== 'done') throw new Error('oczekiwano done');
    expect(out.run).toMatchObject({ status: 'failed', errorCode: 'IMPORT_FAILED' });
    expect(s.errors).toHaveLength(1);
  });

  it('nie startuje rownolegle: w procesie i przy swiezym biegu innej instancji; stary bieg nie blokuje', async () => {
    const s = setup();
    const [a, b] = await Promise.all([s.service.runOnce(), s.service.runOnce()]);
    expect([a.kind, b.kind].sort()).toEqual(['done', 'skipped']);
    const other = new InMemoryErpImportStore();
    await other.startRun({ provider: 'fakturownia', since: formatIsoUtc(T0 - 1000), startedAt: formatIsoUtc(T0 - 60_000) });
    const svc = new ErpImportService({ clock: s.clock, store: other, provider: 'fakturownia', adapter: s.adapter, pipelineClock: s.pipelineClock, random: seededRandom(2) });
    expect((await svc.runOnce()).kind).toBe('skipped');
    s.clock.advance(STALE_RUN_MS + 1000);
    expect((await svc.runOnce()).kind).toBe('done');
  });

  it('porzucony bieg running jest zamykany jako ABANDONED przy kolejnym starcie', async () => {
    const s = setup();
    const old = await s.store.startRun({ provider: 'fakturownia', since: formatIsoUtc(T0 - 1000), startedAt: formatIsoUtc(T0 - STALE_RUN_MS - 60_000) });
    expect((await s.service.runOnce()).kind).toBe('done');
    expect(s.store.runs.get(old)).toMatchObject({ status: 'failed', errorCode: 'ABANDONED' });
  });

  it('Pg tryStartRun: zamyka porzucone i startuje atomowo jedna instrukcja z blokada; null gdy trwa swiezy bieg', async () => {
    const calls: string[] = [];
    let rows: Record<string, unknown>[] = [{ id: 'r9' }];
    const db = { query: async (sql: string) => { calls.push(sql); return { rows: sql.startsWith('INSERT') ? rows : [] }; } };
    const pg = new PgErpImportStore(db as never);
    const r = { provider: 'fakturownia' as const, since: 's', startedAt: 'a' };
    expect(await pg.tryStartRun(r, 'stale')).toBe('r9');
    expect(calls[0]).toContain('ABANDONED');
    expect(calls[1]).toContain('pg_try_advisory_xact_lock');
    expect(calls[1]).toContain('NOT EXISTS');
    rows = [];
    expect(await pg.tryStartRun(r, 'stale')).toBeNull();
  });

  it('status zwraca HWM, licznik i ostatni bieg', async () => {
    const s = setup();
    await s.service.runOnce();
    expect(await s.service.status()).toMatchObject({ provider: 'fakturownia', lastSuccessfulStart: formatIsoUtc(T0), documents: 3, lastRun: { status: 'ok' } });
  });
});

describe('ErpImportLoop (cisza nocna)', () => {
  it('poza oknem 07:00-18:30 Warszawa nie uruchamia importu', async () => {
    const clock = new FakeClock(new Date('2026-12-02T18:30:00Z'));
    let runs = 0;
    const loop = new ErpImportLoop(clock, { runOnce: async () => (runs++, { kind: 'skipped', reason: 'already_running' } as const) });
    expect(await loop.tick()).toBe('outside_window');
    clock.set(new Date('2026-12-02T09:00:00Z'));
    expect(await loop.tick()).toBe('ran');
    expect(await loop.tick()).toBe('too_soon');
    expect(runs).toBe(1);
  });
});

describe('PgErpImportStore (atrapa Queryable)', () => {
  it('zapis dokumentu idempotentny: ON CONFLICT DO NOTHING, has po kluczu', async () => {
    const calls: { text: string; params: unknown[] | undefined }[] = [];
    const seen = new Set<string>();
    const db = {
      query: async (text: string, params?: unknown[]) => {
        calls.push({ text, params });
        if (text.includes('INSERT INTO erp_import_documents')) seen.add(String(params?.[0]));
        if (text.includes('SELECT 1 FROM erp_import_documents')) return { rows: seen.has(String(params?.[0])) ? [{ '?column?': 1 }] : [] };
        return { rows: [] };
      },
    };
    const st = new PgErpImportStore(db);
    const sink = st.sink('r1', 'fakturownia', () => 'now');
    await sink.savePurchaseOrder({ poNumber: 'FZ_1', supplierNipHash: null, orderDate: '2026-12-02', currency: 'PLN', lines: [{ lineNo: 1, sku: 'A', qty: '1', unit: 'szt', unitPriceMinor: 100 }] });
    expect(calls[0]?.text).toMatch(/ON CONFLICT \(external_key\) DO NOTHING/);
    expect(calls[0]?.params?.[0]).toBe('fakturownia:purchase_order:FZ_1');
    expect(await st.keys().has('fakturownia:purchase_order:FZ_1')).toBe(true);
    expect(await st.keys().has('fakturownia:purchase_order:FZ_9')).toBe(false);
  });
});

describe('claim atomowy importu ERP', () => {
  it('InMemory: rownolegle claim tego samego klucza wygrywa jeden; release zwalnia', async () => {
    const k = new InMemoryErpImportStore().keys();
    const res = await Promise.all([k.claim?.('fake:purchase_order:A'), k.claim?.('fake:purchase_order:A'), k.claim?.('fake:purchase_order:A')]);
    expect(res.filter(Boolean)).toHaveLength(1);
    await k.release?.('fake:purchase_order:A');
    expect(await k.claim?.('fake:purchase_order:A')).toBe(true);
  });
  it('Pg (atrapa): claim = INSERT ON CONFLICT z TTL, wygrywa tylko gdy RETURNING zwroci wiersz', async () => {
    const owned = new Set<string>();
    const calls: string[] = [];
    const db = {
      query: async (text: string, params?: unknown[]) => {
        calls.push(text);
        if (text.includes('INSERT INTO erp_import_claims')) {
          const k = String(params?.[0]);
          if (owned.has(k)) return { rows: [] };
          owned.add(k);
          return { rows: [{ external_key: k }] };
        }
        if (text.includes('DELETE FROM erp_import_claims')) owned.delete(String(params?.[0]));
        return { rows: [] };
      },
    };
    const k = new PgErpImportStore(db, () => Date.parse('2026-12-03T10:00:00Z')).keys();
    expect(await Promise.all([k.claim?.('fake:goods_receipt:G1'), k.claim?.('fake:goods_receipt:G1')])).toEqual([true, false]);
    expect(calls[0]).toMatch(/ON CONFLICT \(external_key\) DO UPDATE .* WHERE erp_import_claims\.claimed_at < \$3/s);
    await k.release?.('fake:goods_receipt:G1');
    expect(await k.claim?.('fake:goods_receipt:G1')).toBe(true);
  });
});

describe('claim ERP: ogrodzenie wlasciciela i sprzatanie', () => {
  // Atrapa tabeli claimow: external_key -> claimed_at; INSERT wygrywa dla nowego klucza lub claimu starszego niz TTL ($3).
  const mkDb = () => {
    const rows = new Map<string, string>();
    const db = {
      query: async (text: string, params?: unknown[]) => {
        if (text.includes('INSERT INTO erp_import_claims')) {
          const [k, at, ttl] = [String(params?.[0]), String(params?.[1]), String(params?.[2])];
          const cur = rows.get(k);
          if (cur !== undefined && !(cur < ttl)) return { rows: [] };
          rows.set(k, at);
          return { rows: [{ external_key: k }] };
        }
        if (text.includes('DELETE FROM erp_import_claims')) {
          if (rows.get(String(params?.[0])) === params?.[1]) rows.delete(String(params?.[0]));
        }
        return { rows: [] };
      },
    };
    return { rows, db };
  };
  const key = 'fake:purchase_order:X';

  it('release nie kasuje claimu przejetego przez inna instancje po TTL', async () => {
    const { rows, db } = mkDb();
    let t = Date.parse('2026-12-03T10:00:00Z');
    const a = new PgErpImportStore(db, () => t).keys();
    const b = new PgErpImportStore(db, () => t).keys();
    expect(await a.claim?.(key)).toBe(true);
    t += 16 * 60_000; // po TTL (15 min)
    expect(await b.claim?.(key)).toBe(true); // B przejmuje porzucony claim
    await a.release?.(key); // spozniony release A nie moze zdjac claimu B
    expect(rows.has(key)).toBe(true);
    expect(await new PgErpImportStore(db, () => t).keys().claim?.(key)).toBe(false);
    await b.release?.(key);
    expect(rows.has(key)).toBe(false);
  });

  it('add() zdejmuje wlasny claim po zapisie dokumentu (tabela claimow nie rosnie)', async () => {
    const { rows, db } = mkDb();
    const k = new PgErpImportStore(db, () => 0).keys();
    await k.claim?.(key);
    await k.add(key);
    expect(rows.size).toBe(0);
  });

  it('SQL claimu nie przyznaje klucza z zapisanym dokumentem (zamyka wyscig has/claim po add)', async () => {
    const seen: string[] = [];
    const k = new PgErpImportStore({ query: async (t: string) => (seen.push(t), { rows: [] }) }, () => 0).keys();
    await k.claim?.(key);
    expect(seen[0]).toMatch(/WHERE NOT EXISTS \(SELECT 1 FROM erp_import_documents WHERE external_key = \$1::text\)/);
  });
});

describe('wire: flaga env', () => {
  const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date(T0)) };
  it('domyslnie wylaczony', () => {
    expect(isErpImportEnabled({})).toBe(false);
    expect(isErpImportEnabled({ ERP_IMPORT_ENABLED: 'true' })).toBe(false);
    expect(createErpImport({ ...base, env: {} })).toBeUndefined();
  });
  it('wlaczony tylko dla 1; konfiguracja z env z bezpiecznymi domyslnymi', () => {
    expect(createErpImport({ ...base, env: { ERP_IMPORT_ENABLED: '1' }, store: new InMemoryErpImportStore() })).toBeDefined();
    expect(parseErpImportConfig({ ERP_IMPORT_LOOKBACK_DAYS: '90' })).toMatchObject({ initialLookbackDays: 90 });
    expect(parseErpImportConfig({ ERP_IMPORT_LOOKBACK_DAYS: '-5' })).toMatchObject({ initialLookbackDays: 30 });
  });
});

describe('trasy', () => {
  const mk = async (enabled: boolean, role: 'admin' | 'viewer' | 'compliance' | null) => {
    const s = setup();
    const app = buildApp({
      checks: { postgres: async () => undefined, nats: async () => undefined },
      register: (a) => registerErpImportRoutes(a, { ...(enabled ? { service: s.service } : {}), authenticate: async () => (role ? { id: 'p1', role } : undefined) }),
    });
    return { app, s };
  };
  it('401 bez uwierzytelnienia, 403 dla compliance', async () => {
    expect((await (await mk(true, null)).app.inject({ method: 'GET', url: '/api/v1/p2p/erp-import/status' })).statusCode).toBe(401);
    expect((await (await mk(true, 'compliance')).app.inject({ method: 'GET', url: '/api/v1/p2p/erp-import/status' })).statusCode).toBe(403);
  });
  it('wylaczony: status enabled=false, reczny bieg 409', async () => {
    const { app } = await mk(false, 'admin');
    expect((await app.inject({ method: 'GET', url: '/api/v1/p2p/erp-import/status' })).json()).toEqual({ enabled: false });
    expect((await app.inject({ method: 'POST', url: '/api/v1/p2p/erp-import/run' })).statusCode).toBe(409);
  });
  it('admin uruchamia reczny bieg, viewer czyta status i historie, ale nie uruchamia', async () => {
    const { app } = await mk(true, 'admin');
    const run = await app.inject({ method: 'POST', url: '/api/v1/p2p/erp-import/run' });
    expect(run.statusCode).toBe(200);
    expect(run.json()).toMatchObject({ ok: true, run: { imported: 3 } });
    expect((await app.inject({ method: 'GET', url: '/api/v1/p2p/erp-import/status' })).json()).toMatchObject({ enabled: true, documents: 3 });
    expect((await app.inject({ method: 'GET', url: '/api/v1/p2p/erp-import/runs?limit=5' })).json().runs).toHaveLength(1);
    const v = await mk(true, 'viewer');
    expect((await v.app.inject({ method: 'POST', url: '/api/v1/p2p/erp-import/run' })).statusCode).toBe(403);
    expect((await v.app.inject({ method: 'GET', url: '/api/v1/p2p/erp-import/status' })).statusCode).toBe(200);
  });
});

describe('ErpImportService metryki (K-03)', () => {
  it('sukces liczy bieg i ustawia znacznik, blad liczy powod', async () => {
    const metrics = new IntegrationMetrics();
    const s = setup();
    const svc = new ErpImportService({ clock: s.clock, store: s.store, provider: 'fakturownia', adapter: s.adapter, pipelineClock: s.pipelineClock, random: seededRandom(7), metrics });
    await svc.runOnce();
    expect(metrics.get('erp_import_runs_total', { status: 'ok' })).toBe(1);
    expect(metrics.gauge('erp_import_last_success_timestamp_seconds')).toBe(Math.floor(T0 / 1000));
    const bad = new ErpImportService({ clock: s.clock, store: s.store, provider: 'fakturownia', adapter: async () => { throw new Error('x'); }, pipelineClock: s.pipelineClock, random: seededRandom(7), metrics });
    s.clock.advance(3_600_000);
    await bad.runOnce();
    expect(metrics.get('erp_import_runs_total', { status: 'failed' })).toBe(1);
    expect(metrics.get('erp_import_errors_total', { reason: 'IMPORT_FAILED' })).toBe(1);
    expect(metrics.gauge('erp_import_last_success_timestamp_seconds')).toBe(Math.floor(T0 / 1000));
  });

  it('createErpImport przekazuje metryki do serwisu', async () => {
    const metrics = new IntegrationMetrics();
    const s = setup();
    const w = createErpImport({ db: { query: async () => ({ rows: [] }) }, clock: s.clock, env: { ERP_IMPORT_ENABLED: '1', ERP_PROVIDER: 'fakturownia', ERP_FAKTUROWNIA_SUBDOMAIN: 'firma' }, store: s.store, adapter: s.adapter, pipelineClock: s.pipelineClock, random: seededRandom(7), metrics });
    await w?.service.runOnce();
    expect(metrics.get('erp_import_runs_total', { status: 'ok' })).toBe(1);
  });
});
