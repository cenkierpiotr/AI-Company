import type { Queryable } from '../safety/counter-store.js';
import type { Actual, Budget, BudgetLine, CostCenter, ForecastLine } from './types.js';

export interface BudgetingStore {
  /** Idempotentnie po kodzie: zwraca istniejace centrum zamiast duplikatu. */
  insertCostCenter(c: CostCenter): Promise<{ costCenter: CostCenter; created: boolean }>;
  getCostCenter(id: string): Promise<CostCenter | undefined>;
  getCostCenterByCode(code: string): Promise<CostCenter | undefined>;
  closeCostCenter(id: string): Promise<CostCenter | undefined>;
  /** Idempotentnie po (rok, centrum). */
  insertBudget(b: Budget): Promise<{ budget: Budget; created: boolean }>;
  getBudget(id: string): Promise<Budget | undefined>;
  listBudgets(fiscalYear: number): Promise<Budget[]>;
  /** Zastepuje plan tylko dla budzetu w statusie draft; zwraca false dla zatwierdzonego. */
  replaceLines(budgetId: string, lines: BudgetLine[]): Promise<boolean>;
  listLines(budgetId: string): Promise<BudgetLine[]>;
  /** Zatwierdza tylko z draft (atomowo); undefined gdy juz zatwierdzony. */
  approveBudget(id: string, by: string, nowIso: string): Promise<Budget | undefined>;
  /** Upsert wykonania; zwraca true gdy wartosc sie zmienila lub powstala. */
  upsertActual(a: Actual): Promise<boolean>;
  listActuals(costCenterId: string, year: number): Promise<Actual[]>;
  replaceForecast(budgetId: string, lines: ForecastLine[]): Promise<void>;
  listForecast(budgetId: string): Promise<ForecastLine[]>;
  /** Idempotentnie: alert dla (budzet, okres) powstaje raz. */
  markVarianceAlert(budgetId: string, period: string, nowIso: string): Promise<boolean>;
}

export class InMemoryBudgetingStore implements BudgetingStore {
  readonly costCenters = new Map<string, CostCenter>();
  readonly budgets = new Map<string, Budget>();
  readonly lines = new Map<string, BudgetLine[]>();
  readonly actuals = new Map<string, Actual>();
  readonly forecasts = new Map<string, ForecastLine[]>();
  readonly alerts = new Set<string>();

  async insertCostCenter(c: CostCenter): Promise<{ costCenter: CostCenter; created: boolean }> {
    const dup = [...this.costCenters.values()].find((x) => x.code === c.code);
    if (dup) return { costCenter: dup, created: false };
    this.costCenters.set(c.id, c);
    return { costCenter: c, created: true };
  }
  async getCostCenter(id: string): Promise<CostCenter | undefined> {
    return this.costCenters.get(id);
  }
  async getCostCenterByCode(code: string): Promise<CostCenter | undefined> {
    return [...this.costCenters.values()].find((x) => x.code === code);
  }
  async closeCostCenter(id: string): Promise<CostCenter | undefined> {
    const cur = this.costCenters.get(id);
    if (!cur) return undefined;
    const next = { ...cur, status: 'closed' as const };
    this.costCenters.set(id, next);
    return next;
  }
  async insertBudget(b: Budget): Promise<{ budget: Budget; created: boolean }> {
    const dup = [...this.budgets.values()].find((x) => x.fiscalYear === b.fiscalYear && x.costCenterId === b.costCenterId);
    if (dup) return { budget: dup, created: false };
    this.budgets.set(b.id, b);
    return { budget: b, created: true };
  }
  async getBudget(id: string): Promise<Budget | undefined> {
    return this.budgets.get(id);
  }
  async listBudgets(fiscalYear: number): Promise<Budget[]> {
    return [...this.budgets.values()].filter((x) => x.fiscalYear === fiscalYear);
  }
  async replaceLines(budgetId: string, lines: BudgetLine[]): Promise<boolean> {
    if (this.budgets.get(budgetId)?.status !== 'draft') return false;
    this.lines.set(budgetId, [...lines].sort((a, b) => a.month - b.month));
    return true;
  }
  async listLines(budgetId: string): Promise<BudgetLine[]> {
    return this.lines.get(budgetId) ?? [];
  }
  async approveBudget(id: string, by: string, nowIso: string): Promise<Budget | undefined> {
    const cur = this.budgets.get(id);
    if (!cur || cur.status !== 'draft') return undefined;
    const next: Budget = { ...cur, status: 'approved', approvedBy: by, approvedAt: nowIso };
    this.budgets.set(id, next);
    return next;
  }
  async upsertActual(a: Actual): Promise<boolean> {
    const key = `${a.costCenterId}|${a.period}`;
    const cur = this.actuals.get(key);
    if (cur && cur.actualMinor === a.actualMinor) return false;
    this.actuals.set(key, a);
    return true;
  }
  async listActuals(costCenterId: string, year: number): Promise<Actual[]> {
    return [...this.actuals.values()].filter((x) => x.costCenterId === costCenterId && x.period.startsWith(`${year}-`));
  }
  async replaceForecast(budgetId: string, lines: ForecastLine[]): Promise<void> {
    this.forecasts.set(budgetId, lines);
  }
  async listForecast(budgetId: string): Promise<ForecastLine[]> {
    return this.forecasts.get(budgetId) ?? [];
  }
  async markVarianceAlert(budgetId: string, period: string): Promise<boolean> {
    const k = `${budgetId}|${period}`;
    if (this.alerts.has(k)) return false;
    this.alerts.add(k);
    return true;
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

const toCostCenter = (r: Record<string, unknown>): CostCenter => ({
  id: String(r['id']),
  code: String(r['code']),
  name: String(r['name']),
  status: String(r['status']) as CostCenter['status'],
  createdAt: iso(r['created_at']),
});
const toBudget = (r: Record<string, unknown>): Budget => ({
  id: String(r['id']),
  fiscalYear: Number(r['fiscal_year']),
  costCenterId: String(r['cost_center_id']),
  status: String(r['status']) as Budget['status'],
  approvedBy: strOrNull(r['approved_by']),
  approvedAt: isoOrNull(r['approved_at']),
  createdAt: iso(r['created_at']),
});

export class PgBudgetingStore implements BudgetingStore {
  constructor(private readonly db: Queryable) {}

  async insertCostCenter(c: CostCenter): Promise<{ costCenter: CostCenter; created: boolean }> {
    const ins = await this.db.query('INSERT INTO budgeting_cost_centers (id, code, name, status, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (code) DO NOTHING RETURNING *', [c.id, c.code, c.name, c.status, c.createdAt]);
    if (ins.rows[0]) return { costCenter: toCostCenter(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM budgeting_cost_centers WHERE code = $1', [c.code]);
    return { costCenter: toCostCenter(ex.rows[0] ?? {}), created: false };
  }
  async getCostCenter(id: string): Promise<CostCenter | undefined> {
    const r = (await this.db.query('SELECT * FROM budgeting_cost_centers WHERE id = $1', [id])).rows[0];
    return r ? toCostCenter(r) : undefined;
  }
  async getCostCenterByCode(code: string): Promise<CostCenter | undefined> {
    const r = (await this.db.query('SELECT * FROM budgeting_cost_centers WHERE code = $1', [code])).rows[0];
    return r ? toCostCenter(r) : undefined;
  }
  async closeCostCenter(id: string): Promise<CostCenter | undefined> {
    const r = (await this.db.query("UPDATE budgeting_cost_centers SET status = 'closed' WHERE id = $1 RETURNING *", [id])).rows[0];
    return r ? toCostCenter(r) : undefined;
  }
  async insertBudget(b: Budget): Promise<{ budget: Budget; created: boolean }> {
    const ins = await this.db.query(
      'INSERT INTO budgeting_budgets (id, fiscal_year, cost_center_id, status, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (fiscal_year, cost_center_id) DO NOTHING RETURNING *',
      [b.id, b.fiscalYear, b.costCenterId, b.status, b.createdAt],
    );
    if (ins.rows[0]) return { budget: toBudget(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM budgeting_budgets WHERE fiscal_year = $1 AND cost_center_id = $2', [b.fiscalYear, b.costCenterId]);
    return { budget: toBudget(ex.rows[0] ?? {}), created: false };
  }
  async getBudget(id: string): Promise<Budget | undefined> {
    const r = (await this.db.query('SELECT * FROM budgeting_budgets WHERE id = $1', [id])).rows[0];
    return r ? toBudget(r) : undefined;
  }
  async listBudgets(fiscalYear: number): Promise<Budget[]> {
    return (await this.db.query('SELECT * FROM budgeting_budgets WHERE fiscal_year = $1 ORDER BY created_at', [fiscalYear])).rows.map(toBudget);
  }
  async replaceLines(budgetId: string, lines: BudgetLine[]): Promise<boolean> {
    const st = (await this.db.query('SELECT status FROM budgeting_budgets WHERE id = $1', [budgetId])).rows[0];
    if (!st || st['status'] !== 'draft') return false;
    for (const l of lines) {
      await this.db.query('INSERT INTO budgeting_lines (budget_id, month, plan_minor) VALUES ($1, $2, $3) ON CONFLICT (budget_id, month) DO UPDATE SET plan_minor = EXCLUDED.plan_minor', [budgetId, l.month, l.planMinor]);
    }
    return true;
  }
  async listLines(budgetId: string): Promise<BudgetLine[]> {
    return (await this.db.query('SELECT budget_id, month, plan_minor FROM budgeting_lines WHERE budget_id = $1 ORDER BY month', [budgetId])).rows.map((r) => ({
      budgetId: String(r['budget_id']),
      month: Number(r['month']),
      planMinor: Number(r['plan_minor']),
    }));
  }
  async approveBudget(id: string, by: string, nowIso: string): Promise<Budget | undefined> {
    const r = (await this.db.query("UPDATE budgeting_budgets SET status = 'approved', approved_by = $2, approved_at = $3 WHERE id = $1 AND status = 'draft' RETURNING *", [id, by, nowIso])).rows[0];
    return r ? toBudget(r) : undefined;
  }
  async upsertActual(a: Actual): Promise<boolean> {
    const r = await this.db.query(
      `INSERT INTO budgeting_actuals (cost_center_id, period, actual_minor) VALUES ($1, $2, $3)
       ON CONFLICT (cost_center_id, period) DO UPDATE SET actual_minor = EXCLUDED.actual_minor WHERE budgeting_actuals.actual_minor <> EXCLUDED.actual_minor RETURNING period`,
      [a.costCenterId, a.period, a.actualMinor],
    );
    return r.rows.length > 0;
  }
  async listActuals(costCenterId: string, year: number): Promise<Actual[]> {
    return (await this.db.query('SELECT cost_center_id, period, actual_minor FROM budgeting_actuals WHERE cost_center_id = $1 AND period LIKE $2 ORDER BY period', [costCenterId, `${year}-%`])).rows.map((r) => ({
      costCenterId: String(r['cost_center_id']),
      period: String(r['period']),
      actualMinor: Number(r['actual_minor']),
    }));
  }
  async replaceForecast(budgetId: string, lines: ForecastLine[]): Promise<void> {
    for (const l of lines) {
      await this.db.query(
        `INSERT INTO budgeting_forecasts (budget_id, month, forecast_minor, computed_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (budget_id, month) DO UPDATE SET forecast_minor = EXCLUDED.forecast_minor, computed_at = EXCLUDED.computed_at`,
        [budgetId, l.month, l.forecastMinor, l.computedAt],
      );
    }
  }
  async listForecast(budgetId: string): Promise<ForecastLine[]> {
    return (await this.db.query('SELECT budget_id, month, forecast_minor, computed_at FROM budgeting_forecasts WHERE budget_id = $1 ORDER BY month', [budgetId])).rows.map((r) => ({
      budgetId: String(r['budget_id']),
      month: Number(r['month']),
      forecastMinor: Number(r['forecast_minor']),
      computedAt: iso(r['computed_at']),
    }));
  }
  async markVarianceAlert(budgetId: string, period: string, nowIso: string): Promise<boolean> {
    const r = await this.db.query('INSERT INTO budgeting_variance_alerts (budget_id, period, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING period', [budgetId, period, nowIso]);
    return r.rows.length > 0;
  }
}
