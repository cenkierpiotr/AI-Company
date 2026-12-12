// Wymaga Postgresa (ACOS_TEST_DATABASE_URL): kwarantanna importu ERP (ADR-0022 A) na prawdziwej bazie z migracja 0160.
import { FakeClock } from '@acos/testing';
import { ManualClock, createErpAdapter, rateLimitedFetch, RateLimiterRegistry, seededRandom, type FetchLike } from '@acos/erp-adapter';
import { formatIsoUtc } from '@acos/ksef-read';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { ErpImportService } from '../../src/p2p/erp-import/service.js';
import { PgErpImportStore } from '../../src/p2p/erp-import/store.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';
import { RecordingAudit } from './helpers.js';

const T0 = Date.parse('2026-12-02T09:00:00Z');
const MIN = 60_000;
const BAD = 'fakturownia:purchase_order:FZ_BAD';
const PERSON = '11111111-1111-4111-8111-111111111111';

const goodPo = (n: string) => ({ number: n, issue_date: '2026-12-02', currency: 'PLN', positions: [{ code: 'A', quantity: '1', price_net: '1.00' }] });
const brokenPo = { number: 'FZ BAD', issue_date: '2026-12-02', currency: 'PLN', positions: [{ code: 'A', quantity: 'nie-liczba', price_net: '1.00' }] };
const fixedPo = { ...brokenPo, positions: [{ code: 'A', quantity: '2', price_net: '1.00' }] };

let db: TestDb;
let pool: pg.Pool;
let store: PgErpImportStore;

beforeAll(async () => {
  db = await createTestDb('erp-quarantine-int', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  store = new PgErpImportStore(pool);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});
beforeEach(async () => {
  await pool.query('TRUNCATE erp_import_quarantine, erp_import_claims, erp_import_documents, erp_import_runs CASCADE');
});

function setup(po: { current: unknown[] }) {
  const fetch: FetchLike = (url) => {
    const u = new URL(url);
    const page1 = u.searchParams.get('page') === '1';
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(u.pathname === '/invoices.json' && page1 ? po.current : []) });
  };
  const clock = new FakeClock(new Date(T0));
  const pipelineClock = new ManualClock(1_000_000);
  const limiter = new RateLimiterRegistry(pipelineClock).for('fakturownia');
  const adapter = async () => createErpAdapter({ config: { provider: 'fakturownia', subdomain: 'firma' }, env: { ERP_FAKTUROWNIA_TOKEN: 't' }, fetch: rateLimitedFetch(fetch, limiter) });
  const inbox = new FakeInboxSink();
  const audit = new RecordingAudit();
  const service = new ErpImportService({ clock, store, provider: 'fakturownia', adapter, pipelineClock, random: seededRandom(5), inbox, audit });
  return { clock, inbox, audit, service };
}
const run = async (s: ReturnType<typeof setup>) => {
  const out = await s.service.runOnce();
  if (out.kind !== 'done') throw new Error('oczekiwano done');
  return out.run;
};

describe('kwarantanna ERP na Postgresie', () => {
  it('zly rekord: bieg ok z quarantined=1 (zapisane w bazie), HWM przesuniety, wiersz w kwarantannie, jedno zadanie', async () => {
    const po = { current: [goodPo('FZ 1'), brokenPo, goodPo('FZ 2')] };
    const s = setup(po);
    const r = await run(s);
    expect(r).toMatchObject({ status: 'ok', imported: 2, failures: 0, quarantined: 1 });
    expect((await pool.query('SELECT quarantined, status FROM erp_import_runs WHERE id = $1', [r.id])).rows[0]).toMatchObject({ quarantined: 1, status: 'ok' });
    expect(await store.lastSuccessfulStart('fakturownia')).toBe(formatIsoUtc(T0));
    expect(await store.documentCount()).toBe(2);
    const q = await pool.query('SELECT * FROM erp_import_quarantine');
    expect(q.rows).toHaveLength(1);
    expect(q.rows[0]).toMatchObject({ external_key: BAD, status: 'quarantined', attempts: 1, reason_code: 'RECORD_FAILED', run_id: r.id });
    expect(s.inbox.items).toHaveLength(1);
  });

  it('powtorny bieg: brak duplikatu wiersza i zadania; decyzja release/reject atomowa (tylko z quarantined), CHECK decided_by', async () => {
    const s = setup({ current: [brokenPo] });
    await run(s);
    s.clock.advance(10 * MIN);
    await run(s);
    expect((await pool.query('SELECT count(*)::int AS n FROM erp_import_quarantine')).rows[0]?.['n']).toBe(1);
    expect(s.inbox.items).toHaveLength(1);
    // Rownolegle dwie decyzje: wygrywa dokladnie jedna.
    const res = await Promise.all([s.service.releaseQuarantined(BAD, PERSON), s.service.rejectQuarantined(BAD, PERSON)]);
    expect(res.filter(Boolean)).toHaveLength(1);
    const row = (await pool.query('SELECT status, decided_by, decided_at FROM erp_import_quarantine')).rows[0];
    expect(['released', 'rejected']).toContain(row?.['status']);
    expect(row?.['decided_by']).toBe(PERSON);
    expect(row?.['decided_at']).not.toBeNull();
  });

  it('release -> ponowna proba z cofnietym oknem -> resolved po naprawie rekordu', async () => {
    const po = { current: [brokenPo] as unknown[] };
    const s = setup(po);
    await run(s);
    s.clock.advance(5 * 3_600_000);
    expect(await s.service.releaseQuarantined(BAD, PERSON)).toBe(true);
    po.current = [fixedPo];
    const r = await run(s);
    expect(r.since).toBe(formatIsoUtc(T0 - 30 * 86_400_000));
    expect(r).toMatchObject({ status: 'ok', imported: 1, quarantined: 0 });
    expect((await pool.query('SELECT status FROM erp_import_quarantine')).rows[0]?.['status']).toBe('resolved');
    expect(await store.releasedSince('fakturownia')).toBeNull();
  });

  it('release zlego rekordu, ktory dalej pada: z powrotem quarantined, attempts=2, nowe zadanie', async () => {
    const s = setup({ current: [brokenPo] });
    await run(s);
    await s.service.releaseQuarantined(BAD, PERSON);
    s.clock.advance(MIN);
    await run(s);
    const row = (await pool.query('SELECT status, attempts, decided_by FROM erp_import_quarantine')).rows[0];
    expect(row).toMatchObject({ status: 'quarantined', attempts: 2, decided_by: null });
    expect(s.inbox.items).toHaveLength(2);
  });

  it('reject: audyt z aktorem human, rekord zostaje rejected po kolejnym biegu; lista po statusie', async () => {
    const s = setup({ current: [brokenPo] });
    await run(s);
    expect(await s.service.rejectQuarantined(BAD, PERSON)).toBe(true);
    expect(s.audit.entries.map((e) => e.action)).toEqual(['erp.import.quarantined', 'erp.quarantine.rejected']);
    s.clock.advance(MIN);
    await run(s);
    expect((await s.service.listQuarantine('rejected', 10)).map((q) => q.externalKey)).toEqual([BAD]);
    expect(await s.service.listQuarantine('quarantined', 10)).toEqual([]);
    expect(await store.quarantineOpenCount()).toBe(0);
  });

  it('schemat: CHECK odrzuca niepoprawny status i klucz', async () => {
    const r = await pool.query(`INSERT INTO erp_import_runs (provider, since, started_at) VALUES ('fakturownia', now(), now()) RETURNING id`);
    const id = String(r.rows[0]?.['id']);
    const ins = (key: string, status: string) =>
      pool.query(
        `INSERT INTO erp_import_quarantine (external_key, provider, kind, status, reason_code, run_id, run_since, first_seen_at, last_seen_at) VALUES ($1, 'fakturownia', 'purchase_order', $2, 'RECORD_FAILED', $3, now(), now(), now())`,
        [key, status, id],
      );
    await expect(ins(BAD, 'zly_status')).rejects.toThrow();
    await expect(ins('zly klucz', 'quarantined')).rejects.toThrow();
    await expect(ins(BAD, 'quarantined')).resolves.toBeDefined();
  });
});
