import type { Queryable } from '../safety/counter-store.js';
import type { ApprovalKind, DraDraft, Employee, PayrollRun, RunLine, Timesheet } from './types.js';

export interface PayrollStore {
  /** Idempotentnie po employee_ref. */
  insertEmployee(e: Employee): Promise<{ employee: Employee; created: boolean }>;
  getEmployee(ref: string): Promise<Employee | undefined>;
  listEmployees(): Promise<Employee[]>;
  updateEmployee(ref: string, patch: { baseMinor?: number; active?: boolean; retentionUntil?: string | null }): Promise<Employee | undefined>;
  upsertTimesheet(t: Timesheet): Promise<void>;
  listTimesheets(period: string): Promise<Timesheet[]>;
  /** Usuwa wpisy czasu pracy z retention_until < dzien (YYYY-MM-DD); zwraca liczbe usunietych. */
  purgeTimesheets(beforeDay: string): Promise<number>;
  /** Idempotentnie po okresie. */
  insertRun(r: PayrollRun): Promise<{ run: PayrollRun; created: boolean }>;
  getRun(id: string): Promise<PayrollRun | undefined>;
  getRunByPeriod(period: string): Promise<PayrollRun | undefined>;
  approveRun(id: string, by: string, nowIso: string): Promise<PayrollRun | undefined>;
  /** Zastepuje pozycje tylko dla listy w statusie draft; false dla zatwierdzonej. */
  replaceLines(runId: string, lines: RunLine[]): Promise<boolean>;
  listLines(runId: string): Promise<RunLine[]>;
  /** Idempotentnie po run_id. */
  insertDra(d: DraDraft): Promise<{ dra: DraDraft; created: boolean }>;
  getDra(id: string): Promise<DraDraft | undefined>;
  approveDra(id: string, by: string, nowIso: string): Promise<DraDraft | undefined>;
  markApprovalRequest(subjectId: string, kind: ApprovalKind, nowIso: string): Promise<boolean>;
}

export class InMemoryPayrollStore implements PayrollStore {
  readonly employees = new Map<string, Employee>();
  readonly timesheets = new Map<string, Timesheet>();
  readonly runs = new Map<string, PayrollRun>();
  readonly lines = new Map<string, RunLine[]>();
  readonly dras = new Map<string, DraDraft>();
  readonly requests = new Set<string>();

  async insertEmployee(e: Employee): Promise<{ employee: Employee; created: boolean }> {
    const dup = this.employees.get(e.employeeRef);
    if (dup) return { employee: dup, created: false };
    this.employees.set(e.employeeRef, e);
    return { employee: e, created: true };
  }
  async getEmployee(ref: string): Promise<Employee | undefined> {
    return this.employees.get(ref);
  }
  async listEmployees(): Promise<Employee[]> {
    return [...this.employees.values()];
  }
  async updateEmployee(ref: string, patch: { baseMinor?: number; active?: boolean; retentionUntil?: string | null }): Promise<Employee | undefined> {
    const cur = this.employees.get(ref);
    if (!cur) return undefined;
    const next: Employee = { ...cur, baseMinor: patch.baseMinor ?? cur.baseMinor, active: patch.active ?? cur.active, retentionUntil: patch.retentionUntil === undefined ? cur.retentionUntil : patch.retentionUntil };
    this.employees.set(ref, next);
    return next;
  }
  async upsertTimesheet(t: Timesheet): Promise<void> {
    this.timesheets.set(`${t.employeeRef}|${t.period}`, t);
  }
  async listTimesheets(period: string): Promise<Timesheet[]> {
    return [...this.timesheets.values()].filter((x) => x.period === period);
  }
  async purgeTimesheets(beforeDay: string): Promise<number> {
    let n = 0;
    for (const [k, t] of this.timesheets) {
      if (t.retentionUntil < beforeDay) {
        this.timesheets.delete(k);
        n += 1;
      }
    }
    return n;
  }
  async insertRun(r: PayrollRun): Promise<{ run: PayrollRun; created: boolean }> {
    const dup = [...this.runs.values()].find((x) => x.period === r.period);
    if (dup) return { run: dup, created: false };
    this.runs.set(r.id, r);
    return { run: r, created: true };
  }
  async getRun(id: string): Promise<PayrollRun | undefined> {
    return this.runs.get(id);
  }
  async getRunByPeriod(period: string): Promise<PayrollRun | undefined> {
    return [...this.runs.values()].find((x) => x.period === period);
  }
  async approveRun(id: string, by: string, nowIso: string): Promise<PayrollRun | undefined> {
    const cur = this.runs.get(id);
    if (!cur || cur.status !== 'draft') return undefined;
    const next: PayrollRun = { ...cur, status: 'approved', approvedBy: by, approvedAt: nowIso };
    this.runs.set(id, next);
    return next;
  }
  async replaceLines(runId: string, lines: RunLine[]): Promise<boolean> {
    if (this.runs.get(runId)?.status !== 'draft') return false;
    this.lines.set(runId, [...lines].sort((a, b) => a.employeeRef.localeCompare(b.employeeRef)));
    return true;
  }
  async listLines(runId: string): Promise<RunLine[]> {
    return this.lines.get(runId) ?? [];
  }
  async insertDra(d: DraDraft): Promise<{ dra: DraDraft; created: boolean }> {
    const dup = [...this.dras.values()].find((x) => x.runId === d.runId);
    if (dup) return { dra: dup, created: false };
    this.dras.set(d.id, d);
    return { dra: d, created: true };
  }
  async getDra(id: string): Promise<DraDraft | undefined> {
    return this.dras.get(id);
  }
  async approveDra(id: string, by: string, nowIso: string): Promise<DraDraft | undefined> {
    const cur = this.dras.get(id);
    if (!cur || cur.status !== 'draft') return undefined;
    const next: DraDraft = { ...cur, status: 'approved', approvedBy: by, approvedAt: nowIso };
    this.dras.set(id, next);
    return next;
  }
  async markApprovalRequest(subjectId: string, kind: ApprovalKind): Promise<boolean> {
    const k = `${subjectId}|${kind}`;
    if (this.requests.has(k)) return false;
    this.requests.add(k);
    return true;
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const day = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));

const toEmployee = (r: Record<string, unknown>): Employee => ({
  employeeRef: String(r['employee_ref']),
  contractKind: String(r['contract_kind']) as Employee['contractKind'],
  baseMinor: Number(r['base_minor']),
  active: Boolean(r['active']),
  retentionUntil: r['retention_until'] === null || r['retention_until'] === undefined ? null : day(r['retention_until']),
  createdAt: iso(r['created_at']),
});
const toTimesheet = (r: Record<string, unknown>): Timesheet => ({
  employeeRef: String(r['employee_ref']),
  period: String(r['period']),
  hoursWorked: Number(r['hours_worked']),
  overtimeHours: Number(r['overtime_hours']),
  absenceDays: Number(r['absence_days']),
  retentionUntil: day(r['retention_until']),
});
const toRun = (r: Record<string, unknown>): PayrollRun => ({
  id: String(r['id']),
  period: String(r['period']),
  status: String(r['status']) as PayrollRun['status'],
  approvedBy: strOrNull(r['approved_by']),
  approvedAt: isoOrNull(r['approved_at']),
  retentionUntil: day(r['retention_until']),
  createdAt: iso(r['created_at']),
  createdBy: strOrNull(r['created_by']),
});
const toLine = (r: Record<string, unknown>): RunLine => ({
  runId: String(r['run_id']),
  employeeRef: String(r['employee_ref']),
  grossMinor: Number(r['gross_minor']),
  deductionsMinor: Number(r['deductions_minor']),
  netMinor: Number(r['net_minor']),
});
const toDra = (r: Record<string, unknown>): DraDraft => ({
  id: String(r['id']),
  runId: String(r['run_id']),
  period: String(r['period']),
  status: String(r['status']) as DraDraft['status'],
  employeesCount: Number(r['employees_count']),
  totalGrossMinor: Number(r['total_gross_minor']),
  totalDeductionsMinor: Number(r['total_deductions_minor']),
  approvedBy: strOrNull(r['approved_by']),
  approvedAt: isoOrNull(r['approved_at']),
  createdAt: iso(r['created_at']),
});

export class PgPayrollStore implements PayrollStore {
  constructor(private readonly db: Queryable) {}

  async insertEmployee(e: Employee): Promise<{ employee: Employee; created: boolean }> {
    const ins = await this.db.query('INSERT INTO payroll_employees (employee_ref, contract_kind, base_minor, active, retention_until, created_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (employee_ref) DO NOTHING RETURNING *', [e.employeeRef, e.contractKind, e.baseMinor, e.active, e.retentionUntil, e.createdAt]);
    if (ins.rows[0]) return { employee: toEmployee(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM payroll_employees WHERE employee_ref = $1', [e.employeeRef]);
    return { employee: toEmployee(ex.rows[0] ?? {}), created: false };
  }
  async getEmployee(ref: string): Promise<Employee | undefined> {
    const r = (await this.db.query('SELECT * FROM payroll_employees WHERE employee_ref = $1', [ref])).rows[0];
    return r ? toEmployee(r) : undefined;
  }
  async listEmployees(): Promise<Employee[]> {
    return (await this.db.query('SELECT * FROM payroll_employees ORDER BY employee_ref')).rows.map(toEmployee);
  }
  async updateEmployee(ref: string, patch: { baseMinor?: number; active?: boolean; retentionUntil?: string | null }): Promise<Employee | undefined> {
    const r = (
      await this.db.query(
        `UPDATE payroll_employees SET base_minor = COALESCE($2, base_minor), active = COALESCE($3, active),
         retention_until = CASE WHEN $4::boolean THEN $5::date ELSE retention_until END WHERE employee_ref = $1 RETURNING *`,
        [ref, patch.baseMinor ?? null, patch.active ?? null, patch.retentionUntil !== undefined, patch.retentionUntil ?? null],
      )
    ).rows[0];
    return r ? toEmployee(r) : undefined;
  }
  async upsertTimesheet(t: Timesheet): Promise<void> {
    await this.db.query(
      `INSERT INTO payroll_timesheets (employee_ref, period, hours_worked, overtime_hours, absence_days, retention_until) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (employee_ref, period) DO UPDATE SET hours_worked = EXCLUDED.hours_worked, overtime_hours = EXCLUDED.overtime_hours, absence_days = EXCLUDED.absence_days`,
      [t.employeeRef, t.period, t.hoursWorked, t.overtimeHours, t.absenceDays, t.retentionUntil],
    );
  }
  async listTimesheets(period: string): Promise<Timesheet[]> {
    return (await this.db.query('SELECT * FROM payroll_timesheets WHERE period = $1 ORDER BY employee_ref', [period])).rows.map(toTimesheet);
  }
  async purgeTimesheets(beforeDay: string): Promise<number> {
    const r = await this.db.query('DELETE FROM payroll_timesheets WHERE retention_until < $1::date RETURNING period', [beforeDay]);
    return r.rows.length;
  }
  async insertRun(r: PayrollRun): Promise<{ run: PayrollRun; created: boolean }> {
    const ins = await this.db.query('INSERT INTO payroll_runs (id, period, status, retention_until, created_at, created_by) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (period) DO NOTHING RETURNING *', [r.id, r.period, r.status, r.retentionUntil, r.createdAt, r.createdBy]);
    if (ins.rows[0]) return { run: toRun(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM payroll_runs WHERE period = $1', [r.period]);
    return { run: toRun(ex.rows[0] ?? {}), created: false };
  }
  async getRun(id: string): Promise<PayrollRun | undefined> {
    const r = (await this.db.query('SELECT * FROM payroll_runs WHERE id = $1', [id])).rows[0];
    return r ? toRun(r) : undefined;
  }
  async getRunByPeriod(period: string): Promise<PayrollRun | undefined> {
    const r = (await this.db.query('SELECT * FROM payroll_runs WHERE period = $1', [period])).rows[0];
    return r ? toRun(r) : undefined;
  }
  async approveRun(id: string, by: string, nowIso: string): Promise<PayrollRun | undefined> {
    const r = (await this.db.query("UPDATE payroll_runs SET status = 'approved', approved_by = $2, approved_at = $3 WHERE id = $1 AND status = 'draft' RETURNING *", [id, by, nowIso])).rows[0];
    return r ? toRun(r) : undefined;
  }
  async replaceLines(runId: string, lines: RunLine[]): Promise<boolean> {
    const st = (await this.db.query('SELECT status FROM payroll_runs WHERE id = $1', [runId])).rows[0];
    if (!st || st['status'] !== 'draft') return false;
    for (const l of lines) {
      await this.db.query(
        `INSERT INTO payroll_run_lines (run_id, employee_ref, gross_minor, deductions_minor, net_minor) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (run_id, employee_ref) DO UPDATE SET gross_minor = EXCLUDED.gross_minor, deductions_minor = EXCLUDED.deductions_minor, net_minor = EXCLUDED.net_minor`,
        [runId, l.employeeRef, l.grossMinor, l.deductionsMinor, l.netMinor],
      );
    }
    return true;
  }
  async listLines(runId: string): Promise<RunLine[]> {
    return (await this.db.query('SELECT * FROM payroll_run_lines WHERE run_id = $1 ORDER BY employee_ref', [runId])).rows.map(toLine);
  }
  async insertDra(d: DraDraft): Promise<{ dra: DraDraft; created: boolean }> {
    const ins = await this.db.query(
      'INSERT INTO payroll_dra_drafts (id, run_id, period, status, employees_count, total_gross_minor, total_deductions_minor, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (run_id) DO NOTHING RETURNING *',
      [d.id, d.runId, d.period, d.status, d.employeesCount, d.totalGrossMinor, d.totalDeductionsMinor, d.createdAt],
    );
    if (ins.rows[0]) return { dra: toDra(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM payroll_dra_drafts WHERE run_id = $1', [d.runId]);
    return { dra: toDra(ex.rows[0] ?? {}), created: false };
  }
  async getDra(id: string): Promise<DraDraft | undefined> {
    const r = (await this.db.query('SELECT * FROM payroll_dra_drafts WHERE id = $1', [id])).rows[0];
    return r ? toDra(r) : undefined;
  }
  async approveDra(id: string, by: string, nowIso: string): Promise<DraDraft | undefined> {
    const r = (await this.db.query("UPDATE payroll_dra_drafts SET status = 'approved', approved_by = $2, approved_at = $3 WHERE id = $1 AND status = 'draft' RETURNING *", [id, by, nowIso])).rows[0];
    return r ? toDra(r) : undefined;
  }
  async markApprovalRequest(subjectId: string, kind: ApprovalKind, nowIso: string): Promise<boolean> {
    const r = await this.db.query('INSERT INTO payroll_approval_requests (subject_id, kind, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING kind', [subjectId, kind, nowIso]);
    return r.rows.length > 0;
  }
}
