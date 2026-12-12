// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ErasureService, PgErasureRefusalStore } from '../../src/erasure/index.js';
import { FakeClock } from '@acos/testing';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let store: PgErasureRefusalStore;
const DECIDER = 'a0000000-0000-4000-8000-000000000001';

beforeAll(async () => {
  db = await createTestDb('j-erasure-refusals', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  store = new PgErasureRefusalStore(pool);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('PgErasureRefusalStore (Postgres)', () => {
  it('serwis: odmowa zapisana w Postgresie, historia i lista aktywnych zgodne', async () => {
    const clock = new FakeClock(new Date('2026-12-07T10:00:00Z'));
    const svc = new ErasureService(store, clock);
    const ref = `subj-${randomUUID()}`;
    const out = await svc.evaluate({
      subjectRef: ref,
      dataCategory: 'payroll.timesheets',
      retentionClass: 'payroll',
      retentionStartIso: '2026-01-01T00:00:00.000Z',
      decidedBy: DECIDER,
      reason: 'Obowiazek retencji dokumentacji placowej.',
    });
    expect(out.allowed).toBe(false);
    const h = await svc.history(ref);
    expect(h).toHaveLength(1);
    expect(h[0]?.retainedUntil).toBe('2036-12-29T00:00:00.000Z');
    expect((await svc.active()).some((r) => r.subjectRef === ref)).toBe(true);
  });

  it('CHECK: zla decyzja i pusta podstawa prawna odrzucone', async () => {
    const base = { id: randomUUID(), subjectRef: 's', dataCategory: 'a.b', retentionClass: 'payroll', legalBasis: 'KP', retainedUntil: '2036-01-01T00:00:00.000Z', decision: 'refused' as const, reason: 'r', decidedBy: DECIDER, createdAt: '2026-12-07T10:00:00.000Z' };
    await expect(store.insert({ ...base, decision: 'erased' as unknown as 'refused' })).rejects.toThrow();
    await expect(store.insert({ ...base, id: randomUUID(), legalBasis: '' })).rejects.toThrow();
  });

  it('append-only: app_rw nie ma UPDATE, DELETE ani TRUNCATE na erasure_refusals', async () => {
    const r = await pool.query(
      `SELECT has_table_privilege('app_rw', 'erasure_refusals', 'SELECT') AS s, has_table_privilege('app_rw', 'erasure_refusals', 'INSERT') AS i,
              has_table_privilege('app_rw', 'erasure_refusals', 'UPDATE') AS u, has_table_privilege('app_rw', 'erasure_refusals', 'DELETE') AS d,
              has_table_privilege('app_rw', 'erasure_refusals', 'TRUNCATE') AS t`,
    );
    expect(r.rows[0]).toEqual({ s: true, i: true, u: false, d: false, t: false });
  });
});
