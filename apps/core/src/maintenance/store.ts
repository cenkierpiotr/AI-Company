import type { Queryable } from '../safety/counter-store.js';
import type { Asset, AssetKind, InspectionPlan, WorkOrder, WorkOrderStatus } from './types.js';

export interface WorkOrderPatch {
  status?: WorkOrderStatus;
  plannedDate?: string | null;
  approvedBy?: string | null;
  completedBy?: string | null;
  dispatchRef?: string | null;
}

export interface MaintenanceStore {
  /** Idempotentnie po `ref`. */
  insertAsset(a: Asset): Promise<{ asset: Asset; created: boolean }>;
  getAsset(id: string): Promise<Asset | undefined>;
  insertPlan(p: InspectionPlan): Promise<{ plan: InspectionPlan; created: boolean }>;
  getPlan(id: string): Promise<InspectionPlan | undefined>;
  listPlans(): Promise<InspectionPlan[]>;
  /** Wpis do logu przegladow idempotentny po (plan, data); true gdy nowy. */
  insertInspectionLog(planId: string, doneOn: string, recordedBy: string, createdAt: string): Promise<boolean>;
  updatePlanSchedule(id: string, nextDue: string, lastDone: string): Promise<InspectionPlan | undefined>;
  /** Idempotentnie po `ref`. */
  insertOrder(o: WorkOrder): Promise<{ order: WorkOrder; created: boolean }>;
  getOrder(id: string): Promise<WorkOrder | undefined>;
  /** Zmiana tylko z oczekiwanego statusu `from` (kontrola wyscigu). */
  updateOrder(id: string, from: WorkOrderStatus, patch: WorkOrderPatch): Promise<WorkOrder | undefined>;
}

const merge = (cur: WorkOrder, p: WorkOrderPatch): WorkOrder => ({
  ...cur,
  status: p.status ?? cur.status,
  plannedDate: p.plannedDate === undefined ? cur.plannedDate : p.plannedDate,
  approvedBy: p.approvedBy === undefined ? cur.approvedBy : p.approvedBy,
  completedBy: p.completedBy === undefined ? cur.completedBy : p.completedBy,
  dispatchRef: p.dispatchRef === undefined ? cur.dispatchRef : p.dispatchRef,
});

export class InMemoryMaintenanceStore implements MaintenanceStore {
  readonly assets = new Map<string, Asset>();
  readonly plans = new Map<string, InspectionPlan>();
  readonly orders = new Map<string, WorkOrder>();
  readonly log = new Set<string>();

  async insertAsset(a: Asset): Promise<{ asset: Asset; created: boolean }> {
    const dup = [...this.assets.values()].find((x) => x.ref === a.ref);
    if (dup) return { asset: dup, created: false };
    this.assets.set(a.id, a);
    return { asset: a, created: true };
  }
  async getAsset(id: string): Promise<Asset | undefined> {
    return this.assets.get(id);
  }
  async insertPlan(p: InspectionPlan): Promise<{ plan: InspectionPlan; created: boolean }> {
    const dup = [...this.plans.values()].find((x) => x.ref === p.ref);
    if (dup) return { plan: dup, created: false };
    this.plans.set(p.id, p);
    return { plan: p, created: true };
  }
  async getPlan(id: string): Promise<InspectionPlan | undefined> {
    return this.plans.get(id);
  }
  async listPlans(): Promise<InspectionPlan[]> {
    return [...this.plans.values()];
  }
  async insertInspectionLog(planId: string, doneOn: string): Promise<boolean> {
    const k = `${planId}|${doneOn}`;
    if (this.log.has(k)) return false;
    this.log.add(k);
    return true;
  }
  async updatePlanSchedule(id: string, nextDue: string, lastDone: string): Promise<InspectionPlan | undefined> {
    const cur = this.plans.get(id);
    if (!cur) return undefined;
    const next = { ...cur, nextDue, lastDone };
    this.plans.set(id, next);
    return next;
  }
  async insertOrder(o: WorkOrder): Promise<{ order: WorkOrder; created: boolean }> {
    const dup = [...this.orders.values()].find((x) => x.ref === o.ref);
    if (dup) return { order: dup, created: false };
    this.orders.set(o.id, o);
    return { order: o, created: true };
  }
  async getOrder(id: string): Promise<WorkOrder | undefined> {
    return this.orders.get(id);
  }
  async updateOrder(id: string, from: WorkOrderStatus, patch: WorkOrderPatch): Promise<WorkOrder | undefined> {
    const cur = this.orders.get(id);
    if (!cur || cur.status !== from) return undefined;
    const next = merge(cur, patch);
    this.orders.set(id, next);
    return next;
  }
}

type Row = Record<string, unknown>;
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const dateOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const toAsset = (r: Row): Asset => ({ id: String(r['id']), ref: String(r['ref']), kind: String(r['kind']) as AssetKind, createdAt: iso(r['created_at']) });
const toPlan = (r: Row): InspectionPlan => ({
  id: String(r['id']),
  ref: String(r['ref']),
  assetId: String(r['asset_id']),
  cadenceDays: Number(r['cadence_days']),
  nextDue: dateOrNull(r['next_due']) ?? '',
  lastDone: dateOrNull(r['last_done']),
  createdAt: iso(r['created_at']),
});
const toOrder = (r: Row): WorkOrder => ({
  id: String(r['id']),
  ref: String(r['ref']),
  assetId: String(r['asset_id']),
  kind: String(r['kind']) as WorkOrder['kind'],
  priority: String(r['priority']) as WorkOrder['priority'],
  status: String(r['status']) as WorkOrderStatus,
  plannedDate: dateOrNull(r['planned_date']),
  approvedBy: strOrNull(r['approved_by']),
  completedBy: strOrNull(r['completed_by']),
  dispatchRef: strOrNull(r['dispatch_ref']),
  createdAt: iso(r['created_at']),
});

export class PgMaintenanceStore implements MaintenanceStore {
  constructor(private readonly db: Queryable) {}

  async insertAsset(a: Asset): Promise<{ asset: Asset; created: boolean }> {
    const ins = await this.db.query('INSERT INTO maint_assets (id, ref, kind, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (ref) DO NOTHING RETURNING *', [a.id, a.ref, a.kind, a.createdAt]);
    if (ins.rows[0]) return { asset: toAsset(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM maint_assets WHERE ref = $1', [a.ref]);
    return { asset: toAsset(ex.rows[0] ?? {}), created: false };
  }
  async getAsset(id: string): Promise<Asset | undefined> {
    const r = (await this.db.query('SELECT * FROM maint_assets WHERE id = $1', [id])).rows[0];
    return r ? toAsset(r) : undefined;
  }
  async insertPlan(p: InspectionPlan): Promise<{ plan: InspectionPlan; created: boolean }> {
    const ins = await this.db.query('INSERT INTO maint_inspection_plans (id, ref, asset_id, cadence_days, next_due, created_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (ref) DO NOTHING RETURNING *', [p.id, p.ref, p.assetId, p.cadenceDays, p.nextDue, p.createdAt]);
    if (ins.rows[0]) return { plan: toPlan(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM maint_inspection_plans WHERE ref = $1', [p.ref]);
    return { plan: toPlan(ex.rows[0] ?? {}), created: false };
  }
  async getPlan(id: string): Promise<InspectionPlan | undefined> {
    const r = (await this.db.query('SELECT * FROM maint_inspection_plans WHERE id = $1', [id])).rows[0];
    return r ? toPlan(r) : undefined;
  }
  async listPlans(): Promise<InspectionPlan[]> {
    return (await this.db.query('SELECT * FROM maint_inspection_plans ORDER BY next_due, ref', [])).rows.map(toPlan);
  }
  async insertInspectionLog(planId: string, doneOn: string, recordedBy: string, createdAt: string): Promise<boolean> {
    const r = await this.db.query('INSERT INTO maint_inspections_log (plan_id, done_on, recorded_by, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING plan_id', [planId, doneOn, recordedBy, createdAt]);
    return r.rows.length > 0;
  }
  async updatePlanSchedule(id: string, nextDue: string, lastDone: string): Promise<InspectionPlan | undefined> {
    const r = (await this.db.query('UPDATE maint_inspection_plans SET next_due = $2, last_done = $3 WHERE id = $1 RETURNING *', [id, nextDue, lastDone])).rows[0];
    return r ? toPlan(r) : undefined;
  }
  async insertOrder(o: WorkOrder): Promise<{ order: WorkOrder; created: boolean }> {
    const ins = await this.db.query('INSERT INTO maint_work_orders (id, ref, asset_id, kind, priority, status, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (ref) DO NOTHING RETURNING *', [o.id, o.ref, o.assetId, o.kind, o.priority, o.status, o.createdAt]);
    if (ins.rows[0]) return { order: toOrder(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM maint_work_orders WHERE ref = $1', [o.ref]);
    return { order: toOrder(ex.rows[0] ?? {}), created: false };
  }
  async getOrder(id: string): Promise<WorkOrder | undefined> {
    const r = (await this.db.query('SELECT * FROM maint_work_orders WHERE id = $1', [id])).rows[0];
    return r ? toOrder(r) : undefined;
  }
  async updateOrder(id: string, from: WorkOrderStatus, p: WorkOrderPatch): Promise<WorkOrder | undefined> {
    const r = (
      await this.db.query(
        `UPDATE maint_work_orders SET status = COALESCE($3, status), planned_date = COALESCE($4, planned_date), approved_by = COALESCE($5, approved_by),
           completed_by = COALESCE($6, completed_by), dispatch_ref = COALESCE($7, dispatch_ref)
         WHERE id = $1 AND status = $2 RETURNING *`,
        [id, from, p.status ?? null, p.plannedDate ?? null, p.approvedBy ?? null, p.completedBy ?? null, p.dispatchRef ?? null],
      )
    ).rows[0];
    return r ? toOrder(r) : undefined;
  }
}
