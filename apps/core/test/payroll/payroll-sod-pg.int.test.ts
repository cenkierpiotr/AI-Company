// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appRwUpdatableColumns } from '../mgmt-kit/pg-priv.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

// Migracja 0510: CHECK payroll_runs_sod (zatwierdzajacy <> autor) na prawdziwej bazie.
let db: TestDb;
let pool: pg.Pool;
const A = randomUUID();
const B = randomUUID();
let n = 0;
const period = () => `2026-${String(++n).padStart(2, '0')}`;

beforeAll(async () => {
  db = await createTestDb('payroll-sod-int', true);
  pool = new pg.Pool({ connectionString: db.url, max: 3 });
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

const insert = (createdBy: string | null, status: 'draft' | 'approved', approvedBy: string | null) =>
  pool.query(
    `INSERT INTO payroll_runs (id, period, status, approved_by, approved_at, retention_until, created_at, created_by)
     VALUES ($1, $2, $3, $4, CASE WHEN $4::uuid IS NULL THEN NULL ELSE now() END, '2031-12-31', now(), $5)`,
    [randomUUID(), period(), status, approvedBy, createdBy],
  );

describe('payroll_runs_sod (0510)', () => {
  it('constraint istnieje', async () => {
    const r = await pool.query(`SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_sod' AND conrelid = 'payroll_runs'::regclass`);
    expect(r.rows).toHaveLength(1);
  });

  it('ta sama osoba jako autor i zatwierdzajacy: baza odrzuca INSERT', async () => {
    await expect(insert(A, 'approved', A)).rejects.toThrow(/payroll_runs_sod/);
  });

  it('inna osoba zatwierdza: dozwolone', async () => {
    await expect(insert(A, 'approved', B)).resolves.toBeDefined();
  });

  it('szkic z autorem bez zatwierdzenia: dozwolony; created_by NULL (wiersze historyczne): SoD niesprawdzalna, dozwolone', async () => {
    await expect(insert(A, 'draft', null)).resolves.toBeDefined();
    await expect(insert(null, 'approved', A)).resolves.toBeDefined();
  });

  it('UPDATE zatwierdzenia przez autora jest odrzucony, przez innego dozwolony', async () => {
    const id = randomUUID();
    await pool.query(`INSERT INTO payroll_runs (id, period, retention_until, created_at, created_by) VALUES ($1, $2, '2031-12-31', now(), $3)`, [id, period(), A]);
    await expect(pool.query(`UPDATE payroll_runs SET status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`, [id, A])).rejects.toThrow(/payroll_runs_sod/);
    await pool.query(`UPDATE payroll_runs SET status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`, [id, B]);
    expect((await pool.query('SELECT status FROM payroll_runs WHERE id = $1', [id])).rows[0]).toMatchObject({ status: 'approved' });
  });

  it('app_rw nie moze zmienic autora po fakcie (created_by poza kolumnami UPDATE)', async () => {
    expect(await appRwUpdatableColumns(pool, 'payroll_runs')).toEqual(['approved_at', 'approved_by', 'status']);
  });
});
