// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgPayrollStore } from '../../src/payroll/store.js';
import type { DraDraft, Employee, PayrollRun, Timesheet } from '../../src/payroll/types.js';
import { appRwCanDelete, appRwUpdatableColumns, tableColumns } from '../mgmt-kit/pg-priv.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let s: PgPayrollStore;
const NOW = '2026-12-01T10:00:00.000Z';
const human = randomUUID();

const employee = (over: Partial<Employee> = {}): Employee => ({ employeeRef: randomUUID(), contractKind: 'employment', baseMinor: 500000, active: true, retentionUntil: null, createdAt: NOW, ...over });
const sheet = (employeeRef: string, period = '2026-11', over: Partial<Timesheet> = {}): Timesheet => ({ employeeRef, period, hoursWorked: 160, overtimeHours: 8, absenceDays: 1, retentionUntil: '2031-12-31', ...over });
const run = (period: string): PayrollRun => ({ id: randomUUID(), period, status: 'draft', approvedBy: null, approvedAt: null, retentionUntil: '2031-12-31', createdAt: NOW, createdBy: null });
const dra = (runId: string, period: string): DraDraft => ({
  id: randomUUID(), runId, period, status: 'draft', employeesCount: 2, totalGrossMinor: 1000000, totalDeductionsMinor: 200000, approvedBy: null, approvedAt: null, createdAt: NOW,
});

beforeAll(async () => {
  db = await createTestDb('w10b-pg-payroll-store', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  s = new PgPayrollStore(pool);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('PgPayrollStore (Postgres)', () => {
  it('migracje: tabele payroll_* istnieja', async () => {
    const r = await pool.query(`SELECT count(*)::int c FROM information_schema.tables WHERE table_name LIKE 'payroll\\_%'`);
    expect(r.rows[0].c).toBe(6);
  });
  it('RODO/PII: brak kolumn z danymi osobowymi, pracownik tylko jako uuid', async () => {
    const cols = [...(await tableColumns(pool, 'payroll_employees')), ...(await tableColumns(pool, 'payroll_timesheets')), ...(await tableColumns(pool, 'payroll_run_lines'))];
    for (const bad of ['name', 'first_name', 'last_name', 'email', 'pesel', 'iban', 'address']) expect(cols).not.toContain(bad);
    const t = await pool.query(`SELECT data_type FROM information_schema.columns WHERE table_name = 'payroll_employees' AND column_name = 'employee_ref'`);
    expect(t.rows[0].data_type).toBe('uuid');
  });
  it('pracownik: roundtrip, idempotencja po employee_ref, CHECK, update (retencja ustaw/wyzeruj)', async () => {
    const e = employee();
    const ins = await s.insertEmployee(e);
    expect(ins.created).toBe(true);
    expect(await s.getEmployee(e.employeeRef)).toEqual(e);
    const dup = await s.insertEmployee({ ...e, baseMinor: 1 });
    expect(dup.created).toBe(false);
    expect(dup.employee.baseMinor).toBe(500000);
    await expect(s.insertEmployee(employee({ baseMinor: -1 }))).rejects.toThrow();
    await expect(s.insertEmployee(employee({ contractKind: 'slave' as never }))).rejects.toThrow();
    const u1 = await s.updateEmployee(e.employeeRef, { baseMinor: 600000, retentionUntil: '2031-01-31' });
    expect(u1?.baseMinor).toBe(600000);
    expect(u1?.retentionUntil).toBe('2031-01-31');
    const u2 = await s.updateEmployee(e.employeeRef, { active: false });
    expect(u2?.active).toBe(false);
    expect(u2?.retentionUntil).toBe('2031-01-31');
    expect((await s.updateEmployee(e.employeeRef, { retentionUntil: null }))?.retentionUntil).toBeNull();
    expect(await s.updateEmployee(randomUUID(), { active: true })).toBeUndefined();
    expect((await s.listEmployees()).length).toBeGreaterThanOrEqual(1);
  });
  it('czas pracy: upsert, CHECK okresu i godzin, FK, purge wygaslych (DELETE tylko tu)', async () => {
    const e = employee();
    await s.insertEmployee(e);
    await s.upsertTimesheet(sheet(e.employeeRef));
    await s.upsertTimesheet(sheet(e.employeeRef, '2026-11', { hoursWorked: 170 }));
    const l = await s.listTimesheets('2026-11');
    const mine = l.filter((t) => t.employeeRef === e.employeeRef);
    expect(mine.length).toBe(1);
    expect(mine[0]?.hoursWorked).toBe(170);
    expect(mine[0]?.retentionUntil).toBe('2031-12-31');
    await expect(s.upsertTimesheet(sheet(e.employeeRef, '2026-13'))).rejects.toThrow();
    await expect(s.upsertTimesheet(sheet(e.employeeRef, '2026-10', { hoursWorked: 745 }))).rejects.toThrow();
    await expect(s.upsertTimesheet(sheet(randomUUID()))).rejects.toThrow();
    await s.upsertTimesheet(sheet(e.employeeRef, '2020-01', { retentionUntil: '2025-01-01' }));
    await s.upsertTimesheet(sheet(e.employeeRef, '2020-02', { retentionUntil: '2025-06-01' }));
    expect(await s.purgeTimesheets('2025-03-01')).toBe(1);
    expect(await s.listTimesheets('2020-01')).toEqual([]);
    expect((await s.listTimesheets('2020-02')).length).toBe(1);
  });
  it('lista plac: idempotencja po okresie, zatwierdzenie raz, CHECK spojnosci approved', async () => {
    const r = run('2026-11');
    expect((await s.insertRun(r)).created).toBe(true);
    const dup = await s.insertRun(run('2026-11'));
    expect(dup.created).toBe(false);
    expect(dup.run.id).toBe(r.id);
    expect((await s.getRunByPeriod('2026-11'))?.id).toBe(r.id);
    await expect(s.insertRun(run('2026-1'))).rejects.toThrow();
    await expect(pool.query(`UPDATE payroll_runs SET status = 'approved' WHERE id = $1`, [r.id])).rejects.toThrow();
    const ok = await s.approveRun(r.id, human, NOW);
    expect(ok?.status).toBe('approved');
    expect(ok?.approvedBy).toBe(human);
    expect(await s.approveRun(r.id, human, NOW)).toBeUndefined();
  });
  it('pozycje: replaceLines tylko dla draftu, nadpisanie, CHECK kwot, zatwierdzona = false', async () => {
    const r = run('2026-10');
    await s.insertRun(r);
    const emp = randomUUID();
    const line = (net: number) => ({ runId: r.id, employeeRef: emp, grossMinor: 1000, deductionsMinor: 200, netMinor: net });
    expect(await s.replaceLines(r.id, [line(800)])).toBe(true);
    expect(await s.replaceLines(r.id, [line(790)])).toBe(true);
    const lines = await s.listLines(r.id);
    expect(lines.length).toBe(1);
    expect(lines[0]?.netMinor).toBe(790);
    await expect(s.replaceLines(r.id, [{ ...line(1), netMinor: -5 }])).rejects.toThrow();
    expect(await s.replaceLines(randomUUID(), [line(1)])).toBe(false);
    await s.approveRun(r.id, human, NOW);
    expect(await s.replaceLines(r.id, [line(1)])).toBe(false);
    expect((await s.listLines(r.id))[0]?.netMinor).toBe(790);
  });
  it('DRA: idempotencja po run_id, zatwierdzenie raz, FK do listy, CHECK kwot', async () => {
    const r = run('2026-09');
    await s.insertRun(r);
    const d = dra(r.id, '2026-09');
    expect((await s.insertDra(d)).created).toBe(true);
    expect(await s.getDra(d.id)).toEqual(d);
    const dup = await s.insertDra(dra(r.id, '2026-09'));
    expect(dup.created).toBe(false);
    expect(dup.dra.id).toBe(d.id);
    await expect(s.insertDra(dra(randomUUID(), '2026-09'))).rejects.toThrow();
    await expect(s.insertDra({ ...dra(r.id, '2026-09'), totalGrossMinor: -1 })).rejects.toThrow();
    const ok = await s.approveDra(d.id, human, NOW);
    expect(ok?.status).toBe('approved');
    expect(await s.approveDra(d.id, human, NOW)).toBeUndefined();
  });
  it('prosby o zatwierdzenie: znacznik raz na (subject, kind)', async () => {
    const id = randomUUID();
    expect(await s.markApprovalRequest(id, 'run', NOW)).toBe(true);
    expect(await s.markApprovalRequest(id, 'run', NOW)).toBe(false);
    expect(await s.markApprovalRequest(id, 'dra', NOW)).toBe(true);
    await expect(pool.query(`INSERT INTO payroll_approval_requests (subject_id, kind, created_at) VALUES ($1, 'x', now())`, [id])).rejects.toThrow();
  });
  it('uprawnienia app_rw: DELETE tylko na czasie pracy, UPDATE tylko wskazane kolumny', async () => {
    expect(await appRwCanDelete(pool, 'payroll_timesheets')).toBe(true);
    for (const t of ['payroll_employees', 'payroll_runs', 'payroll_run_lines', 'payroll_dra_drafts', 'payroll_approval_requests']) {
      expect(await appRwCanDelete(pool, t)).toBe(false);
    }
    expect(await appRwUpdatableColumns(pool, 'payroll_employees')).toEqual(['active', 'base_minor', 'retention_until']);
    expect(await appRwUpdatableColumns(pool, 'payroll_runs')).toEqual(['approved_at', 'approved_by', 'status']);
    expect(await appRwUpdatableColumns(pool, 'payroll_approval_requests')).toEqual([]);
  });
  it('SoD (0510): baza odrzuca zatwierdzenie listy przez jej autora', async () => {
    const author = randomUUID();
    const r = { ...run('2026-12'), createdBy: author };
    await s.insertRun(r);
    expect((await s.getRun(r.id))?.createdBy).toBe(author);
    await expect(s.approveRun(r.id, author, NOW)).rejects.toThrow();
    expect((await s.approveRun(r.id, human, NOW))?.status).toBe('approved');
  });
});
