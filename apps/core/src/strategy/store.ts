import type { Queryable } from '../safety/counter-store.js';
import type { KeyResult, Kpi, KpiReading, Objective } from './types.js';

export interface StrategyStore {
  /** Idempotentnie po (okres, tytul). */
  insertObjective(o: Objective): Promise<{ objective: Objective; created: boolean }>;
  getObjective(id: string): Promise<Objective | undefined>;
  listObjectives(period: string): Promise<Objective[]>;
  /** Zmiana statusu z oczekiwanego statusu (atomowo); undefined gdy status inny. */
  transitionObjective(id: string, from: Objective['status'], to: Objective['status'], by: string, nowIso: string): Promise<Objective | undefined>;
  /** Idempotentnie po (cel, tytul). */
  insertKeyResult(k: KeyResult): Promise<{ keyResult: KeyResult; created: boolean }>;
  getKeyResult(id: string): Promise<KeyResult | undefined>;
  listKeyResults(objectiveId: string): Promise<KeyResult[]>;
  updateKeyResult(id: string, currentValue: number, nowIso: string): Promise<KeyResult | undefined>;
  insertKpi(k: Kpi): Promise<{ kpi: Kpi; created: boolean }>;
  getKpi(id: string): Promise<Kpi | undefined>;
  listKpis(): Promise<Kpi[]>;
  /** Upsert odczytu; true gdy wartosc sie zmienila lub powstala. */
  upsertReading(r: KpiReading): Promise<boolean>;
  listReadings(kpiId: string): Promise<KpiReading[]>;
  /** Idempotentnie: alert dla (obiekt, znacznik) powstaje raz. */
  markAlert(subjectId: string, mark: string, nowIso: string): Promise<boolean>;
}

export class InMemoryStrategyStore implements StrategyStore {
  readonly objectives = new Map<string, Objective>();
  readonly keyResults = new Map<string, KeyResult>();
  readonly kpis = new Map<string, Kpi>();
  readonly readings = new Map<string, KpiReading>();
  readonly alerts = new Set<string>();

  async insertObjective(o: Objective): Promise<{ objective: Objective; created: boolean }> {
    const dup = [...this.objectives.values()].find((x) => x.period === o.period && x.title === o.title);
    if (dup) return { objective: dup, created: false };
    this.objectives.set(o.id, o);
    return { objective: o, created: true };
  }
  async getObjective(id: string): Promise<Objective | undefined> {
    return this.objectives.get(id);
  }
  async listObjectives(period: string): Promise<Objective[]> {
    return [...this.objectives.values()].filter((x) => x.period === period);
  }
  async transitionObjective(id: string, from: Objective['status'], to: Objective['status'], by: string, nowIso: string): Promise<Objective | undefined> {
    const cur = this.objectives.get(id);
    if (!cur || cur.status !== from) return undefined;
    const next: Objective = { ...cur, status: to, decidedBy: by, decidedAt: nowIso };
    this.objectives.set(id, next);
    return next;
  }
  async insertKeyResult(k: KeyResult): Promise<{ keyResult: KeyResult; created: boolean }> {
    const dup = [...this.keyResults.values()].find((x) => x.objectiveId === k.objectiveId && x.title === k.title);
    if (dup) return { keyResult: dup, created: false };
    this.keyResults.set(k.id, k);
    return { keyResult: k, created: true };
  }
  async getKeyResult(id: string): Promise<KeyResult | undefined> {
    return this.keyResults.get(id);
  }
  async listKeyResults(objectiveId: string): Promise<KeyResult[]> {
    return [...this.keyResults.values()].filter((x) => x.objectiveId === objectiveId);
  }
  async updateKeyResult(id: string, currentValue: number, nowIso: string): Promise<KeyResult | undefined> {
    const cur = this.keyResults.get(id);
    if (!cur) return undefined;
    const next = { ...cur, currentValue, updatedAt: nowIso };
    this.keyResults.set(id, next);
    return next;
  }
  async insertKpi(k: Kpi): Promise<{ kpi: Kpi; created: boolean }> {
    const dup = [...this.kpis.values()].find((x) => x.code === k.code);
    if (dup) return { kpi: dup, created: false };
    this.kpis.set(k.id, k);
    return { kpi: k, created: true };
  }
  async getKpi(id: string): Promise<Kpi | undefined> {
    return this.kpis.get(id);
  }
  async listKpis(): Promise<Kpi[]> {
    return [...this.kpis.values()];
  }
  async upsertReading(r: KpiReading): Promise<boolean> {
    const key = `${r.kpiId}|${r.period}`;
    const cur = this.readings.get(key);
    if (cur && cur.value === r.value) return false;
    this.readings.set(key, r);
    return true;
  }
  async listReadings(kpiId: string): Promise<KpiReading[]> {
    return [...this.readings.values()].filter((x) => x.kpiId === kpiId).sort((a, b) => a.period.localeCompare(b.period));
  }
  async markAlert(subjectId: string, mark: string): Promise<boolean> {
    const k = `${subjectId}|${mark}`;
    if (this.alerts.has(k)) return false;
    this.alerts.add(k);
    return true;
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));

const toObjective = (r: Record<string, unknown>): Objective => ({
  id: String(r['id']),
  period: String(r['period']),
  title: String(r['title']),
  status: String(r['status']) as Objective['status'],
  ownerRef: strOrNull(r['owner_ref']),
  decidedBy: strOrNull(r['decided_by']),
  decidedAt: isoOrNull(r['decided_at']),
  createdAt: iso(r['created_at']),
});
const toKr = (r: Record<string, unknown>): KeyResult => ({
  id: String(r['id']),
  objectiveId: String(r['objective_id']),
  title: String(r['title']),
  targetValue: Number(r['target_value']),
  startValue: Number(r['start_value']),
  currentValue: Number(r['current_value']),
  updatedAt: iso(r['updated_at']),
});
const toKpi = (r: Record<string, unknown>): Kpi => ({
  id: String(r['id']),
  code: String(r['code']),
  name: String(r['name']),
  direction: String(r['direction']) as Kpi['direction'],
  target: Number(r['target']),
  createdAt: iso(r['created_at']),
});

export class PgStrategyStore implements StrategyStore {
  constructor(private readonly db: Queryable) {}

  async insertObjective(o: Objective): Promise<{ objective: Objective; created: boolean }> {
    const ins = await this.db.query('INSERT INTO strategy_objectives (id, period, title, status, owner_ref, created_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (period, title) DO NOTHING RETURNING *', [o.id, o.period, o.title, o.status, o.ownerRef, o.createdAt]);
    if (ins.rows[0]) return { objective: toObjective(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM strategy_objectives WHERE period = $1 AND title = $2', [o.period, o.title]);
    return { objective: toObjective(ex.rows[0] ?? {}), created: false };
  }
  async getObjective(id: string): Promise<Objective | undefined> {
    const r = (await this.db.query('SELECT * FROM strategy_objectives WHERE id = $1', [id])).rows[0];
    return r ? toObjective(r) : undefined;
  }
  async listObjectives(period: string): Promise<Objective[]> {
    return (await this.db.query('SELECT * FROM strategy_objectives WHERE period = $1 ORDER BY created_at', [period])).rows.map(toObjective);
  }
  async transitionObjective(id: string, from: Objective['status'], to: Objective['status'], by: string, nowIso: string): Promise<Objective | undefined> {
    const r = (await this.db.query('UPDATE strategy_objectives SET status = $3, decided_by = $4, decided_at = $5 WHERE id = $1 AND status = $2 RETURNING *', [id, from, to, by, nowIso])).rows[0];
    return r ? toObjective(r) : undefined;
  }
  async insertKeyResult(k: KeyResult): Promise<{ keyResult: KeyResult; created: boolean }> {
    const ins = await this.db.query(
      'INSERT INTO strategy_key_results (id, objective_id, title, target_value, start_value, current_value, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (objective_id, title) DO NOTHING RETURNING *',
      [k.id, k.objectiveId, k.title, k.targetValue, k.startValue, k.currentValue, k.updatedAt],
    );
    if (ins.rows[0]) return { keyResult: toKr(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM strategy_key_results WHERE objective_id = $1 AND title = $2', [k.objectiveId, k.title]);
    return { keyResult: toKr(ex.rows[0] ?? {}), created: false };
  }
  async getKeyResult(id: string): Promise<KeyResult | undefined> {
    const r = (await this.db.query('SELECT * FROM strategy_key_results WHERE id = $1', [id])).rows[0];
    return r ? toKr(r) : undefined;
  }
  async listKeyResults(objectiveId: string): Promise<KeyResult[]> {
    return (await this.db.query('SELECT * FROM strategy_key_results WHERE objective_id = $1 ORDER BY title', [objectiveId])).rows.map(toKr);
  }
  async updateKeyResult(id: string, currentValue: number, nowIso: string): Promise<KeyResult | undefined> {
    const r = (await this.db.query('UPDATE strategy_key_results SET current_value = $2, updated_at = $3 WHERE id = $1 RETURNING *', [id, currentValue, nowIso])).rows[0];
    return r ? toKr(r) : undefined;
  }
  async insertKpi(k: Kpi): Promise<{ kpi: Kpi; created: boolean }> {
    const ins = await this.db.query('INSERT INTO strategy_kpis (id, code, name, direction, target, created_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (code) DO NOTHING RETURNING *', [k.id, k.code, k.name, k.direction, k.target, k.createdAt]);
    if (ins.rows[0]) return { kpi: toKpi(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM strategy_kpis WHERE code = $1', [k.code]);
    return { kpi: toKpi(ex.rows[0] ?? {}), created: false };
  }
  async getKpi(id: string): Promise<Kpi | undefined> {
    const r = (await this.db.query('SELECT * FROM strategy_kpis WHERE id = $1', [id])).rows[0];
    return r ? toKpi(r) : undefined;
  }
  async listKpis(): Promise<Kpi[]> {
    return (await this.db.query('SELECT * FROM strategy_kpis ORDER BY code')).rows.map(toKpi);
  }
  async upsertReading(r: KpiReading): Promise<boolean> {
    const res = await this.db.query(
      `INSERT INTO strategy_kpi_readings (kpi_id, period, value) VALUES ($1, $2, $3)
       ON CONFLICT (kpi_id, period) DO UPDATE SET value = EXCLUDED.value WHERE strategy_kpi_readings.value <> EXCLUDED.value RETURNING period`,
      [r.kpiId, r.period, r.value],
    );
    return res.rows.length > 0;
  }
  async listReadings(kpiId: string): Promise<KpiReading[]> {
    return (await this.db.query('SELECT kpi_id, period, value FROM strategy_kpi_readings WHERE kpi_id = $1 ORDER BY period', [kpiId])).rows.map((r) => ({ kpiId: String(r['kpi_id']), period: String(r['period']), value: Number(r['value']) }));
  }
  async markAlert(subjectId: string, mark: string, nowIso: string): Promise<boolean> {
    const r = await this.db.query('INSERT INTO strategy_alerts (subject_id, mark, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING mark', [subjectId, mark, nowIso]);
    return r.rows.length > 0;
  }
}
