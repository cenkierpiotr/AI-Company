// Wymaga Postgresa (ACOS_TEST_DATABASE_URL): syntetyczny bieg KSeF dla chaosu na prawdziwej bazie (migracje 0142, 0154).
import { FakeClock } from '@acos/testing';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { abandonStaleRuns, recoverPendingSubmissions, runKsefChaos } from '../../src/chaos/ksef-run.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

const T0 = Date.parse('2026-12-02T09:00:00Z'); // 10:00 Warszawa, w oknie pracy
const opts = (clock: FakeClock) => ({ invoicesPerTask: 5, stepMs: 0, sleep: async () => undefined, clock });

let db: TestDb;
let pool: pg.Pool;
beforeAll(async () => {
  db = await createTestDb('ksef-chaos-run-int', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});
beforeEach(async () => {
  await pool.query('TRUNCATE ksef_export_invoices, ksef_export_runs, ksef_submissions CASCADE');
});
const count = async (t: string): Promise<number> => Number((await pool.query(`SELECT count(*) AS c FROM ${t}`)).rows[0]?.['c']);

describe('chaos ksef-run', () => {
  it('bieg wypelnia obie tabele, drugi bieg nie tworzy duplikatow', async () => {
    const clock = new FakeClock(new Date(T0));
    const r1 = await runKsefChaos(pool, opts(clock));
    expect(r1.outcome).toBe('ok');
    expect(r1.imported).toBe(5);
    expect(await count('ksef_export_invoices')).toBe(5);
    expect(await count('ksef_submissions')).toBe(5);
    expect((await pool.query(`SELECT count(*) AS c FROM ksef_submissions WHERE status = 'pending'`)).rows[0]?.['c']).toBe('0');
    // Po udanym biegu znak wodny przesuwa okno; powtorzenie tego samego okna (jak po awarii przed zapisem biegu) = oznaczamy bieg jako nieudany (znak wodny liczy sie od ostatniego ok).
    await pool.query(`UPDATE ksef_export_runs SET status = 'failed', error_code = 'CRASH'`);
    clock.advance(2 * 3_600_000);
    const r2 = await runKsefChaos(pool, opts(clock));
    expect(r2.outcome).toBe('ok');
    expect(r2.duplicates).toBe(5);
    expect(await count('ksef_export_invoices')).toBe(5);
    expect(await count('ksef_submissions')).toBe(5);
  });

  it('porzucone pending (crash) wznawia nastepny bieg', async () => {
    await pool.query(
      `INSERT INTO ksef_submissions (invoice_id, idempotency_key, approved_by, created_at) VALUES (md5('x')::uuid, repeat('a', 64), md5('chaos-approver')::uuid, now() - interval '5 minutes')`,
    );
    expect(await recoverPendingSubmissions(pool)).toBe(1);
    expect((await pool.query(`SELECT status FROM ksef_submissions`)).rows[0]?.['status']).toBe('sent');
  });

  it('porzucony bieg running jest zamykany i nie blokuje kolejnego', async () => {
    await pool.query(
      `INSERT INTO ksef_export_runs (status, window_from, window_to, started_at) VALUES ('running', now() - interval '2 days', now() - interval '1 day', now() - interval '5 minutes')`,
    );
    expect(await abandonStaleRuns(pool)).toBe(1);
    const r = await runKsefChaos(pool, opts(new FakeClock(new Date(Date.now()))));
    expect(r.outcome === 'ok' || r.outcome === 'failed:WINDOW_CLOSED').toBe(true);
  });
});
