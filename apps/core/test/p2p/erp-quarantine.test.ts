import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { ManualClock, createErpAdapter, rateLimitedFetch, RateLimiterRegistry, seededRandom, type FetchLike } from '@acos/erp-adapter';
import { formatIsoUtc } from '@acos/ksef-read';
import { buildApp } from '../../src/app.js';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { ERP_IMPORT_AGENT_ID, ErpImportService, QUARANTINE_INBOX_TYPE } from '../../src/p2p/erp-import/service.js';
import { InMemoryErpImportStore, PgErpImportStore } from '../../src/p2p/erp-import/store.js';
import { registerErpImportRoutes } from '../../src/p2p/erp-import/routes.js';
import { RecordingAudit } from './helpers.js';
import { refHash } from '../../src/audit/meta.js';

// ADR-0022 opcja A (W46): kwarantanna zlego rekordu ERP, HWM sie przesuwa, A2: zwolnienie/odrzucenie.
const T0 = Date.parse('2026-12-02T09:00:00Z');
const MIN = 60_000;
const BAD = 'fakturownia:purchase_order:FZ_BAD';

type Body = { po: unknown[]; gr?: unknown[] | 'error' };
const goodPo = (n: string) => ({ number: n, issue_date: '2026-12-02', currency: 'PLN', positions: [{ code: 'A', quantity: '1', price_net: '1.00' }] });
const brokenPo = { number: 'FZ BAD', issue_date: '2026-12-02', currency: 'PLN', positions: [{ code: 'A', quantity: 'nie-liczba', price_net: '1.00' }] };
const fixedPo = { ...brokenPo, positions: [{ code: 'A', quantity: '2', price_net: '1.00' }] };

function setup(initial: Body) {
  const state = { body: initial };
  const fetch: FetchLike = (url) => {
    const u = new URL(url);
    const page1 = u.searchParams.get('page') === '1';
    if (u.pathname === '/invoices.json') return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(page1 ? state.body.po : []) });
    if (state.body.gr === 'error') return Promise.resolve({ ok: false, status: 400, json: () => Promise.resolve({}) });
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(page1 ? (state.body.gr ?? []) : []) });
  };
  const clock = new FakeClock(new Date(T0));
  const pipelineClock = new ManualClock(1_000_000);
  const limiter = new RateLimiterRegistry(pipelineClock).for('fakturownia');
  const adapter = async () => createErpAdapter({ config: { provider: 'fakturownia', subdomain: 'firma' }, env: { ERP_FAKTUROWNIA_TOKEN: 't' }, fetch: rateLimitedFetch(fetch, limiter) });
  const store = new InMemoryErpImportStore();
  const inbox = new FakeInboxSink();
  const audit = new RecordingAudit();
  const errors: unknown[] = [];
  const service = new ErpImportService({ clock, store, provider: 'fakturownia', adapter, pipelineClock, random: seededRandom(5), inbox, audit, onError: (e) => errors.push(e) });
  return { clock, store, inbox, audit, service, state, errors };
}

const run = async (s: ReturnType<typeof setup>) => {
  const out = await s.service.runOnce();
  if (out.kind !== 'done') throw new Error('oczekiwano done');
  return out.run;
};

describe('kwarantanna zlego rekordu ERP (ADR-0022 A)', () => {
  it('zly rekord: bieg ok z licznikiem quarantined, HWM sie przesuwa, poprawne zapisane', async () => {
    const s = setup({ po: [goodPo('FZ 1'), brokenPo, goodPo('FZ 2')] });
    const r = await run(s);
    expect(r).toMatchObject({ status: 'ok', imported: 2, failures: 0, quarantined: 1, errorCode: null });
    expect(await s.store.lastSuccessfulStart('fakturownia')).toBe(formatIsoUtc(T0));
    expect(s.store.documents.size).toBe(2);
    expect(s.store.quarantineRows.get(BAD)).toMatchObject({ status: 'quarantined', attempts: 1, kind: 'purchase_order', reasonCode: 'RECORD_FAILED' });
  });

  it('tworzy zadanie w skrzynce decyzji (bez tresci rekordu) i wpis audytu', async () => {
    const s = setup({ po: [goodPo('FZ 1'), brokenPo] });
    await run(s);
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ agentId: ERP_IMPORT_AGENT_ID, type: QUARANTINE_INBOX_TYPE, requiresContentPreview: false, taint: 'internal' });
    expect(s.inbox.items[0]?.payload).toMatchObject({ code: 'ERP_RECORD_QUARANTINED', external_key: BAD, provider: 'fakturownia', attempts: 1 });
    expect(JSON.stringify(s.inbox.items[0]?.payload)).not.toContain('nie-liczba');
    expect(s.audit.entries.map((e) => e.action)).toEqual(['erp.import.quarantined']);
  });

  it('kolejny bieg nie dubluje zadania dla rekordu juz w kwarantannie, a HWM nadal sie przesuwa', async () => {
    const s = setup({ po: [goodPo('FZ 1'), brokenPo] });
    await run(s);
    s.clock.advance(10 * MIN);
    const r2 = await run(s);
    expect(r2).toMatchObject({ status: 'ok', quarantined: 1, imported: 0 });
    expect(s.inbox.items).toHaveLength(1);
    expect(s.store.quarantineRows.get(BAD)?.attempts).toBe(1);
    expect(await s.store.lastSuccessfulStart('fakturownia')).toBe(formatIsoUtc(T0 + 10 * MIN));
  });

  it('blad zrodla (fetch) nadal blokuje HWM: bieg partial, nic do kwarantanny', async () => {
    const s = setup({ po: [goodPo('FZ 1')], gr: 'error' });
    const r = await run(s);
    expect(r.status).toBe('partial');
    expect(r.failures).toBeGreaterThan(0);
    expect(r.quarantined).toBe(0);
    expect(await s.store.lastSuccessfulStart('fakturownia')).toBeNull();
    expect(s.store.quarantineRows.size).toBe(0);
  });

  it('zly rekord naprawiony w ERP: nastepny bieg go importuje, a wpis przechodzi w resolved', async () => {
    const s = setup({ po: [brokenPo] });
    await run(s);
    s.state.body = { po: [fixedPo] };
    s.clock.advance(10 * MIN);
    const r2 = await run(s);
    expect(r2).toMatchObject({ status: 'ok', imported: 1, quarantined: 0 });
    expect(s.store.quarantineRows.get(BAD)?.status).toBe('resolved');
  });
});

describe('A2: zwolnienie i odrzucenie z kwarantanny', () => {
  it('release: zwolniony rekord cofa okno, jest ponawiany; po naprawie resolved; audyt z aktorem human', async () => {
    const s = setup({ po: [brokenPo] });
    await run(s); // since = T0 - 30 dni
    s.clock.advance(5 * 3_600_000);
    expect(await s.service.releaseQuarantined(BAD, 'p-1')).toBe(true);
    expect(s.store.quarantineRows.get(BAD)).toMatchObject({ status: 'released', decidedBy: 'p-1' });
    expect(s.audit.entries.at(-1)).toMatchObject({ action: 'erp.quarantine.released', actor: { kind: 'human', id: 'p-1' }, meta: { ref_hash: refHash(BAD) } });
    s.state.body = { po: [fixedPo] };
    const r = await run(s);
    expect(r.since).toBe(formatIsoUtc(T0 - 30 * 86_400_000)); // okno cofniete do biegu, w ktorym rekord padl
    expect(r).toMatchObject({ status: 'ok', imported: 1 });
    expect(s.store.quarantineRows.get(BAD)?.status).toBe('resolved');
  });

  it('release zlego rekordu, ktory nadal pada: wraca do quarantined (attempts 2) i nowe zadanie w inboxie', async () => {
    const s = setup({ po: [brokenPo] });
    await run(s);
    await s.service.releaseQuarantined(BAD, 'p-1');
    s.clock.advance(MIN);
    const r = await run(s);
    expect(r).toMatchObject({ status: 'ok', quarantined: 1 });
    expect(s.store.quarantineRows.get(BAD)).toMatchObject({ status: 'quarantined', attempts: 2, decidedBy: null });
    expect(s.inbox.items).toHaveLength(2);
  });

  it('release rekordu, ktorego ERP juz nie zwraca: rejected/NOT_RETURNED, okno przestaje sie cofac', async () => {
    const s = setup({ po: [brokenPo] });
    await run(s);
    await s.service.releaseQuarantined(BAD, 'p-1');
    s.state.body = { po: [] };
    s.clock.advance(MIN);
    await run(s);
    expect(s.store.quarantineRows.get(BAD)).toMatchObject({ status: 'rejected', reasonCode: 'NOT_RETURNED' });
    expect(await s.store.releasedSince('fakturownia')).toBeNull();
  });

  it('reject: oznacza rekord jako odrzucony, audyt, brak ponownego alertu po kolejnym biegu', async () => {
    const s = setup({ po: [brokenPo] });
    await run(s);
    expect(await s.service.rejectQuarantined(BAD, 'p-2')).toBe(true);
    expect(s.store.quarantineRows.get(BAD)).toMatchObject({ status: 'rejected', decidedBy: 'p-2' });
    expect(s.audit.entries.at(-1)).toMatchObject({ action: 'erp.quarantine.rejected', actor: { kind: 'human', id: 'p-2' } });
    s.clock.advance(MIN);
    await run(s);
    expect(s.store.quarantineRows.get(BAD)?.status).toBe('rejected');
    expect(s.inbox.items).toHaveLength(1);
  });

  it('decyzja dla nieistniejacego lub juz rozstrzygnietego rekordu zwraca false (bez audytu)', async () => {
    const s = setup({ po: [brokenPo] });
    await run(s);
    const before = s.audit.entries.length;
    expect(await s.service.releaseQuarantined('fakturownia:purchase_order:NIE_MA', 'p-1')).toBe(false);
    await s.service.rejectQuarantined(BAD, 'p-1');
    expect(await s.service.releaseQuarantined(BAD, 'p-1')).toBe(false);
    expect(s.audit.entries.length).toBe(before + 1);
  });

  it('status zawiera liczbe rekordow oczekujacych w kwarantannie', async () => {
    const s = setup({ po: [brokenPo] });
    await run(s);
    expect(await s.service.status()).toMatchObject({ quarantined: 1 });
    await s.service.rejectQuarantined(BAD, 'p-1');
    expect(await s.service.status()).toMatchObject({ quarantined: 0 });
  });
});

describe('trasy kwarantanny', () => {
  const mk = async (role: 'admin' | 'viewer') => {
    const s = setup({ po: [brokenPo] });
    await run(s);
    const app = buildApp({
      checks: { postgres: async () => undefined, nats: async () => undefined },
      register: (a) => registerErpImportRoutes(a, { service: s.service, authenticate: async () => ({ id: 'p1', role }) }),
    });
    return { app, s };
  };
  it('viewer czyta liste, ale nie decyduje (403); admin zwalnia i odrzuca; 404 dla nieznanego klucza, 400 bez klucza', async () => {
    const v = await mk('viewer');
    const list = await v.app.inject({ method: 'GET', url: '/api/v1/p2p/erp-import/quarantine?status=quarantined' });
    expect(list.statusCode).toBe(200);
    expect(list.json().items).toHaveLength(1);
    expect((await v.app.inject({ method: 'POST', url: '/api/v1/p2p/erp-import/quarantine/release', payload: { externalKey: BAD } })).statusCode).toBe(403);

    const a = await mk('admin');
    const post = (action: string, payload: unknown) => a.app.inject({ method: 'POST', url: `/api/v1/p2p/erp-import/quarantine/${action}`, payload: payload as object });
    expect((await post('release', {})).statusCode).toBe(400);
    expect((await post('release', { externalKey: 'fakturownia:purchase_order:X' })).statusCode).toBe(404);
    expect((await post('release', { externalKey: BAD })).json()).toMatchObject({ ok: true, decision: 'release' });
    expect((await post('reject', { externalKey: BAD })).statusCode).toBe(404); // juz released
    expect(a.s.store.quarantineRows.get(BAD)?.status).toBe('released');
  });
});

describe('PgErpImportStore: kwarantanna (atrapa Queryable)', () => {
  it('quarantine: upsert odnawia tylko released/resolved (WHERE), zwraca wiersze RETURNING', async () => {
    const calls: { text: string; params: unknown[] | undefined }[] = [];
    const row = { external_key: BAD, provider: 'fakturownia', kind: 'purchase_order', status: 'quarantined', reason_code: 'RECORD_FAILED', attempts: 1, run_id: 'r1', run_since: 's', first_seen_at: 'n', last_seen_at: 'n', decided_by: null, decided_at: null };
    const db = {
      query: async (text: string, params?: unknown[]) => {
        calls.push({ text, params });
        return { rows: [row] };
      },
    };
    const st = new PgErpImportStore(db);
    const out = await st.quarantine([{ externalKey: BAD, kind: 'purchase_order' }], { id: 'r1', provider: 'fakturownia', since: '2026-12-01T00:00:00.000Z' }, '2026-12-02T09:00:00.000Z');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ externalKey: BAD, status: 'quarantined', attempts: 1, decidedBy: null });
    expect(calls[0]?.text).toMatch(/INSERT INTO erp_import_quarantine/);
    expect(calls[0]?.text).toMatch(/ON CONFLICT \(external_key\) DO UPDATE/);
    expect(calls[0]?.text).toMatch(/WHERE erp_import_quarantine\.status IN \('released', 'resolved'\)/);
    expect(calls[0]?.params?.[0]).toBe(BAD);
  });

  it('decideQuarantine: tylko z quarantined (WHERE), mapuje release->released i reject->rejected; brak wiersza = null', async () => {
    const calls: { text: string; params: unknown[] | undefined }[] = [];
    const db = {
      query: async (text: string, params?: unknown[]) => {
        calls.push({ text, params });
        return { rows: [] as Record<string, unknown>[] };
      },
    };
    const st = new PgErpImportStore(db);
    expect(await st.decideQuarantine(BAD, 'release', 'p1', 'now')).toBeNull();
    await st.decideQuarantine(BAD, 'reject', 'p1', 'now');
    expect(calls[0]?.text).toMatch(/WHERE external_key = \$1 AND status = 'quarantined'/);
    expect(calls[0]?.params).toEqual([BAD, 'released', 'p1', 'now']);
    expect(calls[1]?.params?.[1]).toBe('rejected');
  });

  it('settleQuarantine i releasedSince: SQL z EXISTS dokumentu, released bez dokumentu -> rejected', async () => {
    const calls: string[] = [];
    const db = {
      query: async (text: string) => {
        calls.push(text);
        return { rows: [{ since: new Date('2026-11-01T00:00:00Z') }] as Record<string, unknown>[] };
      },
    };
    const st = new PgErpImportStore(db);
    expect(await st.releasedSince('fakturownia')).toBe('2026-11-01T00:00:00.000Z');
    const r = await st.settleQuarantine('fakturownia', 'now', 'before');
    expect(r).toEqual({ resolved: 1, dropped: 1 });
    expect(calls[1]).toMatch(/EXISTS \(SELECT 1 FROM erp_import_documents d WHERE d\.external_key = q\.external_key\)/);
    expect(calls[2]).toMatch(/NOT_RETURNED/);
  });

  it('finishRun zapisuje licznik quarantined', async () => {
    const calls: { params: unknown[] | undefined }[] = [];
    const db = {
      query: async (_t: string, params?: unknown[]) => {
        calls.push({ params });
        return { rows: [] as Record<string, unknown>[] };
      },
    };
    await new PgErpImportStore(db).finishRun('r1', { status: 'ok', fetched: 1, imported: 0, duplicates: 0, failures: 0, quarantined: 3, retries: 0, errorCode: null, finishedAt: 'x' });
    expect(calls[0]?.params?.[9]).toBe(3);
  });
});
