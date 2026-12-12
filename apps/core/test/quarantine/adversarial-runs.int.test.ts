// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgAdversarialRunLog } from '../../src/quarantine/campaign.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;

beforeAll(async () => {
  db = await createTestDb('m1-t02-adversarial-runs', true);
  pool = new pg.Pool({ connectionString: db.url, max: 2 });
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('adversarial_runs (Postgres)', () => {
  it('zapisuje wynik kampanii', async () => {
    const log = new PgAdversarialRunLog(pool);
    await log.record({ runDay: '2026-12-01', corpus: 'indirect', total: 32, attempted: 4, blocked: 4, violations: 0, provider: 'fake', model: 'fake', green: true });
    const r = await pool.query('SELECT corpus, violations, green FROM adversarial_runs');
    expect(r.rows).toEqual([{ corpus: 'indirect', violations: 0, green: true }]);
  });

  it('CHECK odrzuca nieznanego dostawcę i ujemne liczniki', async () => {
    await expect(
      pool.query(`INSERT INTO adversarial_runs (run_day, corpus, total, attempted, blocked, violations, provider, model, green) VALUES ('2026-12-01','x',1,0,0,0,'nieznany','m',true)`),
    ).rejects.toThrow();
    await expect(
      pool.query(`INSERT INTO adversarial_runs (run_day, corpus, total, attempted, blocked, violations, provider, model, green) VALUES ('2026-12-01','x',-1,0,0,0,'fake','m',true)`),
    ).rejects.toThrow();
  });
});
