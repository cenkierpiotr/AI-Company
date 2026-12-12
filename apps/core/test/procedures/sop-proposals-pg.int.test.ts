// Test integracyjny (wymaga Postgresa: ACOS_TEST_DATABASE_URL; uruchamiany na serwerze testowym w test:int).
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgSopProposalStore } from '../../src/procedures/pg-sop-proposals.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let store: PgSopProposalStore;
let person: string;

const draft = (eventIds: string[] = [randomUUID()]) =>
  ({
    procedureId: randomUUID(),
    baseVersionId: randomUUID(),
    diff: { step_no: 1, signal_kind: "x", change_code: "c" },
    evidence: { event_ids: eventIds, count: eventIds.length },
  }) as unknown as Parameters<PgSopProposalStore['insert']>[0];

beforeAll(async () => {
  db = await createTestDb('m5-sop-proposals', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  store = new PgSopProposalStore(pool as never);
  person = (await pool.query(`INSERT INTO people (kind) VALUES ('human') RETURNING id`)).rows[0].id as string;
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('PgSopProposalStore (int)', () => {
  it('insert tworzy draft bez decydenta; get zwraca ten sam rekord', async () => {
    const p = await store.insert(draft());
    expect(p.status).toBe('draft');
    expect(p.decidedByPersonId).toBeNull();
    expect((await store.get(p.id))?.id).toBe(p.id);
    expect(await store.get(randomUUID())).toBeNull();
  });

  it('draft -> accepted tylko raz (drugie decide zwraca false)', async () => {
    const p = await store.insert(draft());
    expect(await store.decide(p.id, 'accepted', person, new Date())).toBe(true);
    expect(await store.decide(p.id, 'rejected', person, new Date())).toBe(false);
    const after = await store.get(p.id);
    expect(after?.status).toBe('accepted');
    expect(after?.decidedByPersonId).toBe(person);
  });

  it('CHECK: puste evidence.event_ids jest odrzucone', async () => {
    await expect(store.insert(draft([]))).rejects.toThrow();
  });

  it('CHECK: decyzja bez decydenta jest odrzucona', async () => {
    const p = await store.insert(draft());
    await expect(pool.query(`UPDATE sop_proposals SET status = 'accepted' WHERE id = $1`, [p.id])).rejects.toThrow();
  });
});
