import type { Queryable } from '../safety/counter-store.js';
import type { ContractStatus, OrderStatus, PurchaseContract, PurchaseOrder, Quote, Requisition, RequisitionStatus, Rfq, SupplierScore } from './types.js';

export interface ProcurementStore {
  /** Idempotentnie po `ref`: zwraca istniejace zapotrzebowanie zamiast duplikatu. */
  insertRequisition(r: Requisition): Promise<{ requisition: Requisition; created: boolean }>;
  getRequisition(id: string): Promise<Requisition | undefined>;
  /** Zmiana statusu tylko z oczekiwanego statusu `from` (kontrola wyscigu). */
  updateRequisition(id: string, from: RequisitionStatus, patch: { status: RequisitionStatus; decidedBy?: string | null }): Promise<Requisition | undefined>;
  /** Idempotentnie po requisitionId (jeden RFQ na zapotrzebowanie). */
  insertRfq(r: Rfq): Promise<{ rfq: Rfq; created: boolean }>;
  getRfq(id: string): Promise<Rfq | undefined>;
  markRfqSent(id: string, by: string): Promise<Rfq | undefined>;
  /** Idempotentnie po (rfqId, supplierRef). */
  insertQuote(q: Quote): Promise<{ quote: Quote; created: boolean }>;
  getQuote(rfqId: string, supplierRef: string): Promise<Quote | undefined>;
  /** Idempotentnie po requisitionId (jedno zamowienie na zapotrzebowanie). */
  insertOrder(o: PurchaseOrder): Promise<{ order: PurchaseOrder; created: boolean }>;
  getOrder(id: string): Promise<PurchaseOrder | undefined>;
  updateOrder(id: string, from: OrderStatus, patch: { status: OrderStatus; decidedBy?: string | null; dispatchRef?: string | null }): Promise<PurchaseOrder | undefined>;
  /** Idempotentnie po (supplierRef, period). */
  insertScore(s: SupplierScore): Promise<{ score: SupplierScore; created: boolean }>;
  listScores(): Promise<SupplierScore[]>;
  /** Idempotentnie po `ref`. */
  insertContract(c: PurchaseContract): Promise<{ contract: PurchaseContract; created: boolean }>;
  getContract(id: string): Promise<PurchaseContract | undefined>;
  updateContract(id: string, from: ContractStatus, patch: { status: ContractStatus; signedBy?: string | null }): Promise<PurchaseContract | undefined>;
  listContracts(): Promise<PurchaseContract[]>;
}

export class InMemoryProcurementStore implements ProcurementStore {
  readonly requisitions = new Map<string, Requisition>();
  readonly rfqs = new Map<string, Rfq>();
  readonly quotes = new Map<string, Quote>();
  readonly orders = new Map<string, PurchaseOrder>();
  readonly scores = new Map<string, SupplierScore>();
  readonly contracts = new Map<string, PurchaseContract>();

  async insertRequisition(r: Requisition): Promise<{ requisition: Requisition; created: boolean }> {
    const dup = [...this.requisitions.values()].find((x) => x.ref === r.ref);
    if (dup) return { requisition: dup, created: false };
    this.requisitions.set(r.id, r);
    return { requisition: r, created: true };
  }
  async getRequisition(id: string): Promise<Requisition | undefined> {
    return this.requisitions.get(id);
  }
  async updateRequisition(id: string, from: RequisitionStatus, patch: { status: RequisitionStatus; decidedBy?: string | null }): Promise<Requisition | undefined> {
    const cur = this.requisitions.get(id);
    if (!cur || cur.status !== from) return undefined;
    const next = { ...cur, status: patch.status, decidedBy: patch.decidedBy === undefined ? cur.decidedBy : patch.decidedBy };
    this.requisitions.set(id, next);
    return next;
  }
  async insertRfq(r: Rfq): Promise<{ rfq: Rfq; created: boolean }> {
    const dup = [...this.rfqs.values()].find((x) => x.requisitionId === r.requisitionId);
    if (dup) return { rfq: dup, created: false };
    this.rfqs.set(r.id, r);
    return { rfq: r, created: true };
  }
  async getRfq(id: string): Promise<Rfq | undefined> {
    return this.rfqs.get(id);
  }
  async markRfqSent(id: string, by: string): Promise<Rfq | undefined> {
    const cur = this.rfqs.get(id);
    if (!cur || cur.status !== 'draft') return undefined;
    const next: Rfq = { ...cur, status: 'sent', sentBy: by };
    this.rfqs.set(id, next);
    return next;
  }
  async insertQuote(q: Quote): Promise<{ quote: Quote; created: boolean }> {
    const k = `${q.rfqId}|${q.supplierRef}`;
    const dup = this.quotes.get(k);
    if (dup) return { quote: dup, created: false };
    this.quotes.set(k, q);
    return { quote: q, created: true };
  }
  async getQuote(rfqId: string, supplierRef: string): Promise<Quote | undefined> {
    return this.quotes.get(`${rfqId}|${supplierRef}`);
  }
  async insertOrder(o: PurchaseOrder): Promise<{ order: PurchaseOrder; created: boolean }> {
    const dup = [...this.orders.values()].find((x) => x.requisitionId === o.requisitionId || x.poRef === o.poRef);
    if (dup) return { order: dup, created: false };
    this.orders.set(o.id, o);
    return { order: o, created: true };
  }
  async getOrder(id: string): Promise<PurchaseOrder | undefined> {
    return this.orders.get(id);
  }
  async updateOrder(id: string, from: OrderStatus, patch: { status: OrderStatus; decidedBy?: string | null; dispatchRef?: string | null }): Promise<PurchaseOrder | undefined> {
    const cur = this.orders.get(id);
    if (!cur || cur.status !== from) return undefined;
    const next = {
      ...cur,
      status: patch.status,
      decidedBy: patch.decidedBy === undefined ? cur.decidedBy : patch.decidedBy,
      dispatchRef: patch.dispatchRef === undefined ? cur.dispatchRef : patch.dispatchRef,
    };
    this.orders.set(id, next);
    return next;
  }
  async insertScore(s: SupplierScore): Promise<{ score: SupplierScore; created: boolean }> {
    const k = `${s.supplierRef}|${s.period}`;
    const dup = this.scores.get(k);
    if (dup) return { score: dup, created: false };
    this.scores.set(k, s);
    return { score: s, created: true };
  }
  async listScores(): Promise<SupplierScore[]> {
    return [...this.scores.values()];
  }
  async insertContract(c: PurchaseContract): Promise<{ contract: PurchaseContract; created: boolean }> {
    const dup = [...this.contracts.values()].find((x) => x.ref === c.ref);
    if (dup) return { contract: dup, created: false };
    this.contracts.set(c.id, c);
    return { contract: c, created: true };
  }
  async getContract(id: string): Promise<PurchaseContract | undefined> {
    return this.contracts.get(id);
  }
  async updateContract(id: string, from: ContractStatus, patch: { status: ContractStatus; signedBy?: string | null }): Promise<PurchaseContract | undefined> {
    const cur = this.contracts.get(id);
    if (!cur || cur.status !== from) return undefined;
    const next = { ...cur, status: patch.status, signedBy: patch.signedBy === undefined ? cur.signedBy : patch.signedBy };
    this.contracts.set(id, next);
    return next;
  }
  async listContracts(): Promise<PurchaseContract[]> {
    return [...this.contracts.values()];
  }
}

type Row = Record<string, unknown>;
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const dateOnly = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

const toRequisition = (r: Row): Requisition => ({
  id: String(r['id']),
  ref: String(r['ref']),
  itemRef: String(r['item_ref']),
  qty: Number(r['qty']),
  requestedBy: String(r['requested_by']),
  status: String(r['status']) as RequisitionStatus,
  decidedBy: strOrNull(r['decided_by']),
  createdAt: iso(r['created_at']),
});
const toOrder = (r: Row): PurchaseOrder => ({
  id: String(r['id']),
  poRef: String(r['po_ref']),
  requisitionId: String(r['requisition_id']),
  rfqId: String(r['rfq_id']),
  supplierRef: String(r['supplier_ref']),
  status: String(r['status']) as OrderStatus,
  decidedBy: strOrNull(r['decided_by']),
  dispatchRef: strOrNull(r['dispatch_ref']),
  createdAt: iso(r['created_at']),
});
const toScore = (r: Row): SupplierScore => ({
  supplierRef: String(r['supplier_ref']),
  period: String(r['period']),
  onTimePct: Number(r['on_time_pct']),
  qualityPct: Number(r['quality_pct']),
  score: Number(r['score']),
  createdAt: iso(r['created_at']),
});
const toContract = (r: Row): PurchaseContract => ({
  id: String(r['id']),
  ref: String(r['ref']),
  supplierRef: String(r['supplier_ref']),
  validFrom: dateOnly(r['valid_from']),
  validTo: dateOnly(r['valid_to']),
  status: String(r['status']) as ContractStatus,
  signedBy: strOrNull(r['signed_by']),
  createdAt: iso(r['created_at']),
});
const toQuote = (r: Row): Quote => ({ rfqId: String(r['rfq_id']), supplierRef: String(r['supplier_ref']), leadTimeDays: Number(r['lead_time_days']), createdAt: iso(r['created_at']) });

export class PgProcurementStore implements ProcurementStore {
  constructor(private readonly db: Queryable) {}

  async insertRequisition(r: Requisition): Promise<{ requisition: Requisition; created: boolean }> {
    const ins = await this.db.query(
      'INSERT INTO proc_requisitions (id, ref, item_ref, qty, requested_by, status, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (ref) DO NOTHING RETURNING *',
      [r.id, r.ref, r.itemRef, r.qty, r.requestedBy, r.status, r.createdAt],
    );
    if (ins.rows[0]) return { requisition: toRequisition(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM proc_requisitions WHERE ref = $1', [r.ref]);
    return { requisition: toRequisition(ex.rows[0] ?? {}), created: false };
  }
  async getRequisition(id: string): Promise<Requisition | undefined> {
    const r = (await this.db.query('SELECT * FROM proc_requisitions WHERE id = $1', [id])).rows[0];
    return r ? toRequisition(r) : undefined;
  }
  async updateRequisition(id: string, from: RequisitionStatus, patch: { status: RequisitionStatus; decidedBy?: string | null }): Promise<Requisition | undefined> {
    const r = (
      await this.db.query('UPDATE proc_requisitions SET status = $3, decided_by = COALESCE($4, decided_by) WHERE id = $1 AND status = $2 RETURNING *', [id, from, patch.status, patch.decidedBy ?? null])
    ).rows[0];
    return r ? toRequisition(r) : undefined;
  }
  private async suppliersOf(rfqId: string): Promise<string[]> {
    return (await this.db.query('SELECT supplier_ref FROM proc_rfq_suppliers WHERE rfq_id = $1 ORDER BY supplier_ref', [rfqId])).rows.map((x) => String(x['supplier_ref']));
  }
  private async toRfq(r: Row): Promise<Rfq> {
    return { id: String(r['id']), requisitionId: String(r['requisition_id']), supplierRefs: await this.suppliersOf(String(r['id'])), status: String(r['status']) as Rfq['status'], sentBy: strOrNull(r['sent_by']), createdAt: iso(r['created_at']) };
  }
  async insertRfq(r: Rfq): Promise<{ rfq: Rfq; created: boolean }> {
    const ins = await this.db.query('INSERT INTO proc_rfqs (id, requisition_id, status, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (requisition_id) DO NOTHING RETURNING *', [r.id, r.requisitionId, r.status, r.createdAt]);
    if (ins.rows[0]) {
      for (const s of r.supplierRefs) await this.db.query('INSERT INTO proc_rfq_suppliers (rfq_id, supplier_ref) VALUES ($1, $2)', [r.id, s]);
      return { rfq: await this.toRfq(ins.rows[0]), created: true };
    }
    const ex = await this.db.query('SELECT * FROM proc_rfqs WHERE requisition_id = $1', [r.requisitionId]);
    return { rfq: await this.toRfq(ex.rows[0] ?? {}), created: false };
  }
  async getRfq(id: string): Promise<Rfq | undefined> {
    const r = (await this.db.query('SELECT * FROM proc_rfqs WHERE id = $1', [id])).rows[0];
    return r ? this.toRfq(r) : undefined;
  }
  async markRfqSent(id: string, by: string): Promise<Rfq | undefined> {
    const r = (await this.db.query("UPDATE proc_rfqs SET status = 'sent', sent_by = $2 WHERE id = $1 AND status = 'draft' RETURNING *", [id, by])).rows[0];
    return r ? this.toRfq(r) : undefined;
  }
  async insertQuote(q: Quote): Promise<{ quote: Quote; created: boolean }> {
    const ins = await this.db.query('INSERT INTO proc_quotes (rfq_id, supplier_ref, lead_time_days, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING *', [q.rfqId, q.supplierRef, q.leadTimeDays, q.createdAt]);
    if (ins.rows[0]) return { quote: toQuote(ins.rows[0]), created: true };
    return { quote: (await this.getQuote(q.rfqId, q.supplierRef)) ?? q, created: false };
  }
  async getQuote(rfqId: string, supplierRef: string): Promise<Quote | undefined> {
    const r = (await this.db.query('SELECT * FROM proc_quotes WHERE rfq_id = $1 AND supplier_ref = $2', [rfqId, supplierRef])).rows[0];
    return r ? toQuote(r) : undefined;
  }
  async insertOrder(o: PurchaseOrder): Promise<{ order: PurchaseOrder; created: boolean }> {
    const ins = await this.db.query(
      'INSERT INTO proc_purchase_orders (id, po_ref, requisition_id, rfq_id, supplier_ref, status, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING *',
      [o.id, o.poRef, o.requisitionId, o.rfqId, o.supplierRef, o.status, o.createdAt],
    );
    if (ins.rows[0]) return { order: toOrder(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM proc_purchase_orders WHERE requisition_id = $1 OR po_ref = $2', [o.requisitionId, o.poRef]);
    return { order: toOrder(ex.rows[0] ?? {}), created: false };
  }
  async getOrder(id: string): Promise<PurchaseOrder | undefined> {
    const r = (await this.db.query('SELECT * FROM proc_purchase_orders WHERE id = $1', [id])).rows[0];
    return r ? toOrder(r) : undefined;
  }
  async updateOrder(id: string, from: OrderStatus, patch: { status: OrderStatus; decidedBy?: string | null; dispatchRef?: string | null }): Promise<PurchaseOrder | undefined> {
    const r = (
      await this.db.query('UPDATE proc_purchase_orders SET status = $3, decided_by = COALESCE($4, decided_by), dispatch_ref = COALESCE($5, dispatch_ref) WHERE id = $1 AND status = $2 RETURNING *', [
        id,
        from,
        patch.status,
        patch.decidedBy ?? null,
        patch.dispatchRef ?? null,
      ])
    ).rows[0];
    return r ? toOrder(r) : undefined;
  }
  async insertScore(s: SupplierScore): Promise<{ score: SupplierScore; created: boolean }> {
    const ins = await this.db.query(
      'INSERT INTO proc_supplier_scores (supplier_ref, period, on_time_pct, quality_pct, score, created_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING *',
      [s.supplierRef, s.period, s.onTimePct, s.qualityPct, s.score, s.createdAt],
    );
    if (ins.rows[0]) return { score: toScore(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM proc_supplier_scores WHERE supplier_ref = $1 AND period = $2', [s.supplierRef, s.period]);
    return { score: toScore(ex.rows[0] ?? {}), created: false };
  }
  async listScores(): Promise<SupplierScore[]> {
    return (await this.db.query('SELECT * FROM proc_supplier_scores ORDER BY supplier_ref, period')).rows.map(toScore);
  }
  async insertContract(c: PurchaseContract): Promise<{ contract: PurchaseContract; created: boolean }> {
    const ins = await this.db.query(
      'INSERT INTO proc_purchase_contracts (id, ref, supplier_ref, valid_from, valid_to, status, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (ref) DO NOTHING RETURNING *',
      [c.id, c.ref, c.supplierRef, c.validFrom, c.validTo, c.status, c.createdAt],
    );
    if (ins.rows[0]) return { contract: toContract(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM proc_purchase_contracts WHERE ref = $1', [c.ref]);
    return { contract: toContract(ex.rows[0] ?? {}), created: false };
  }
  async getContract(id: string): Promise<PurchaseContract | undefined> {
    const r = (await this.db.query('SELECT * FROM proc_purchase_contracts WHERE id = $1', [id])).rows[0];
    return r ? toContract(r) : undefined;
  }
  async updateContract(id: string, from: ContractStatus, patch: { status: ContractStatus; signedBy?: string | null }): Promise<PurchaseContract | undefined> {
    const r = (await this.db.query('UPDATE proc_purchase_contracts SET status = $3, signed_by = COALESCE($4, signed_by) WHERE id = $1 AND status = $2 RETURNING *', [id, from, patch.status, patch.signedBy ?? null])).rows[0];
    return r ? toContract(r) : undefined;
  }
  async listContracts(): Promise<PurchaseContract[]> {
    return (await this.db.query('SELECT * FROM proc_purchase_contracts ORDER BY ref')).rows.map(toContract);
  }
}
