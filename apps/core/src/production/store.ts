import type { Queryable } from '../safety/counter-store.js';
import type { Bom, ProdOrder, ProdOrderStatus, Settlement } from './types.js';

export interface OrderPatch {
  status?: ProdOrderStatus;
  plannedStart?: string | null;
  plannedEnd?: string | null;
  releasedBy?: string | null;
  closedBy?: string | null;
  dispatchRef?: string | null;
  producedQty?: number | null;
  scrapQty?: number | null;
}

export interface ProductionStore {
  /** Idempotentnie po `ref`. */
  insertBom(b: Bom): Promise<{ bom: Bom; created: boolean }>;
  getBom(id: string): Promise<Bom | undefined>;
  /** Idempotentnie po `ref`. */
  insertOrder(o: ProdOrder): Promise<{ order: ProdOrder; created: boolean }>;
  getOrder(id: string): Promise<ProdOrder | undefined>;
  /** Zmiana tylko z oczekiwanego statusu `from` (kontrola wyscigu). */
  updateOrder(id: string, from: ProdOrderStatus, patch: OrderPatch): Promise<ProdOrder | undefined>;
  listOrders(): Promise<ProdOrder[]>;
  /** Idempotentnie po (zlecenie, komponent). */
  insertSettlements(rows: Settlement[], createdAt: string): Promise<void>;
  listSettlements(orderId: string): Promise<Settlement[]>;
}

const merge = (cur: ProdOrder, p: OrderPatch): ProdOrder => ({
  ...cur,
  status: p.status ?? cur.status,
  plannedStart: p.plannedStart === undefined ? cur.plannedStart : p.plannedStart,
  plannedEnd: p.plannedEnd === undefined ? cur.plannedEnd : p.plannedEnd,
  releasedBy: p.releasedBy === undefined ? cur.releasedBy : p.releasedBy,
  closedBy: p.closedBy === undefined ? cur.closedBy : p.closedBy,
  dispatchRef: p.dispatchRef === undefined ? cur.dispatchRef : p.dispatchRef,
  producedQty: p.producedQty === undefined ? cur.producedQty : p.producedQty,
  scrapQty: p.scrapQty === undefined ? cur.scrapQty : p.scrapQty,
});

export class InMemoryProductionStore implements ProductionStore {
  readonly boms = new Map<string, Bom>();
  readonly orders = new Map<string, ProdOrder>();
  readonly settlements = new Map<string, Settlement>();

  async insertBom(b: Bom): Promise<{ bom: Bom; created: boolean }> {
    const dup = [...this.boms.values()].find((x) => x.ref === b.ref);
    if (dup) return { bom: dup, created: false };
    this.boms.set(b.id, b);
    return { bom: b, created: true };
  }
  async getBom(id: string): Promise<Bom | undefined> {
    return this.boms.get(id);
  }
  async insertOrder(o: ProdOrder): Promise<{ order: ProdOrder; created: boolean }> {
    const dup = [...this.orders.values()].find((x) => x.ref === o.ref);
    if (dup) return { order: dup, created: false };
    this.orders.set(o.id, o);
    return { order: o, created: true };
  }
  async getOrder(id: string): Promise<ProdOrder | undefined> {
    return this.orders.get(id);
  }
  async updateOrder(id: string, from: ProdOrderStatus, patch: OrderPatch): Promise<ProdOrder | undefined> {
    const cur = this.orders.get(id);
    if (!cur || cur.status !== from) return undefined;
    const next = merge(cur, patch);
    this.orders.set(id, next);
    return next;
  }
  async listOrders(): Promise<ProdOrder[]> {
    return [...this.orders.values()];
  }
  async insertSettlements(rows: Settlement[]): Promise<void> {
    for (const r of rows) {
      const k = `${r.orderId}|${r.componentRef}`;
      if (!this.settlements.has(k)) this.settlements.set(k, r);
    }
  }
  async listSettlements(orderId: string): Promise<Settlement[]> {
    return [...this.settlements.values()].filter((s) => s.orderId === orderId).sort((a, b) => a.componentRef.localeCompare(b.componentRef));
  }
}

type Row = Record<string, unknown>;
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const dateOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const toOrder = (r: Row): ProdOrder => ({
  id: String(r['id']),
  ref: String(r['ref']),
  bomId: String(r['bom_id']),
  qty: Number(r['qty']),
  plannedStart: dateOrNull(r['planned_start']),
  plannedEnd: dateOrNull(r['planned_end']),
  status: String(r['status']) as ProdOrderStatus,
  releasedBy: strOrNull(r['released_by']),
  closedBy: strOrNull(r['closed_by']),
  dispatchRef: strOrNull(r['dispatch_ref']),
  producedQty: numOrNull(r['produced_qty']),
  scrapQty: numOrNull(r['scrap_qty']),
  createdAt: iso(r['created_at']),
});

export class PgProductionStore implements ProductionStore {
  constructor(private readonly db: Queryable) {}

  private async toBom(r: Row): Promise<Bom> {
    const lines = (await this.db.query('SELECT component_ref, qty FROM prod_bom_lines WHERE bom_id = $1 ORDER BY component_ref', [r['id']])).rows;
    return { id: String(r['id']), ref: String(r['ref']), productRef: String(r['product_ref']), lines: lines.map((l) => ({ componentRef: String(l['component_ref']), qty: Number(l['qty']) })), createdAt: iso(r['created_at']) };
  }
  async insertBom(b: Bom): Promise<{ bom: Bom; created: boolean }> {
    const ins = await this.db.query('INSERT INTO prod_boms (id, ref, product_ref, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (ref) DO NOTHING RETURNING *', [b.id, b.ref, b.productRef, b.createdAt]);
    if (ins.rows[0]) {
      for (const l of b.lines) await this.db.query('INSERT INTO prod_bom_lines (bom_id, component_ref, qty) VALUES ($1, $2, $3)', [b.id, l.componentRef, l.qty]);
      return { bom: await this.toBom(ins.rows[0]), created: true };
    }
    const ex = await this.db.query('SELECT * FROM prod_boms WHERE ref = $1', [b.ref]);
    return { bom: await this.toBom(ex.rows[0] ?? {}), created: false };
  }
  async getBom(id: string): Promise<Bom | undefined> {
    const r = (await this.db.query('SELECT * FROM prod_boms WHERE id = $1', [id])).rows[0];
    return r ? this.toBom(r) : undefined;
  }
  async insertOrder(o: ProdOrder): Promise<{ order: ProdOrder; created: boolean }> {
    const ins = await this.db.query('INSERT INTO prod_orders (id, ref, bom_id, qty, status, created_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (ref) DO NOTHING RETURNING *', [o.id, o.ref, o.bomId, o.qty, o.status, o.createdAt]);
    if (ins.rows[0]) return { order: toOrder(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM prod_orders WHERE ref = $1', [o.ref]);
    return { order: toOrder(ex.rows[0] ?? {}), created: false };
  }
  async getOrder(id: string): Promise<ProdOrder | undefined> {
    const r = (await this.db.query('SELECT * FROM prod_orders WHERE id = $1', [id])).rows[0];
    return r ? toOrder(r) : undefined;
  }
  async updateOrder(id: string, from: ProdOrderStatus, p: OrderPatch): Promise<ProdOrder | undefined> {
    const r = (
      await this.db.query(
        `UPDATE prod_orders SET status = COALESCE($3, status), planned_start = COALESCE($4, planned_start), planned_end = COALESCE($5, planned_end), released_by = COALESCE($6, released_by),
           closed_by = COALESCE($7, closed_by), dispatch_ref = COALESCE($8, dispatch_ref), produced_qty = COALESCE($9, produced_qty), scrap_qty = COALESCE($10, scrap_qty)
         WHERE id = $1 AND status = $2 RETURNING *`,
        [id, from, p.status ?? null, p.plannedStart ?? null, p.plannedEnd ?? null, p.releasedBy ?? null, p.closedBy ?? null, p.dispatchRef ?? null, p.producedQty ?? null, p.scrapQty ?? null],
      )
    ).rows[0];
    return r ? toOrder(r) : undefined;
  }
  async listOrders(): Promise<ProdOrder[]> {
    return (await this.db.query('SELECT * FROM prod_orders ORDER BY created_at, ref', [])).rows.map(toOrder);
  }
  async insertSettlements(rows: Settlement[], createdAt: string): Promise<void> {
    for (const s of rows) await this.db.query('INSERT INTO prod_settlements (order_id, component_ref, consumed_qty, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [s.orderId, s.componentRef, s.consumedQty, createdAt]);
  }
  async listSettlements(orderId: string): Promise<Settlement[]> {
    return (await this.db.query('SELECT * FROM prod_settlements WHERE order_id = $1 ORDER BY component_ref', [orderId])).rows.map((r) => ({ orderId: String(r['order_id']), componentRef: String(r['component_ref']), consumedQty: Number(r['consumed_qty']) }));
  }
}
