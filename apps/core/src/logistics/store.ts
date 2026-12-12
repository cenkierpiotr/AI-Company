import { randomUUID } from 'node:crypto';
import type { Queryable } from '../safety/counter-store.js';
import type { DamageProtocol, Reservation, ReserveOutcome, ReturnPickup, ReturnPickupStatus, Shipment, ShipmentItem, ShipmentStatus, StockLevel } from './types.js';

export interface LogisticsStore {
  /** Przyjecie towaru na stan (on_hand += qty). */
  receive(sku: string, qty: number): Promise<StockLevel>;
  stockLevel(sku: string): Promise<StockLevel | null>;
  /** Atomowa rezerwacja: nigdy ponizej zera, idempotentna po (orderRef, sku). */
  reserve(sku: string, qty: number, orderRef: string, atIso: string): Promise<ReserveOutcome>;
  reservation(orderRef: string, sku: string): Promise<Reservation | null>;
  insertShipment(orderRef: string, items: ShipmentItem[], atIso: string): Promise<{ shipment: Shipment; created: boolean }>;
  getShipment(id: string): Promise<Shipment | null>;
  /** Tylko z draft; null gdy brak lub nie jest draft. */
  approveShipment(id: string, by: string, pickupRef: string): Promise<Shipment | null>;
  setShipmentStatus(id: string, status: ShipmentStatus): Promise<Shipment | null>;
  insertDamage(shipmentId: string, evidenceRefs: string[], atIso: string): Promise<{ protocol: DamageProtocol; created: boolean }>;
  insertReturn(shipmentId: string, atIso: string): Promise<{ pickup: ReturnPickup; created: boolean }>;
  getReturn(id: string): Promise<ReturnPickup | null>;
  /** Tylko z draft; null gdy brak lub rozstrzygniete. */
  decideReturn(id: string, status: Exclude<ReturnPickupStatus, 'draft'>, by: string, pickupRef: string | null): Promise<ReturnPickup | null>;
}

const level = (sku: string, onHand: number, reserved: number): StockLevel => ({ sku, onHand, reserved, available: onHand - reserved });

export class InMemoryLogisticsStore implements LogisticsStore {
  readonly stock = new Map<string, { onHand: number; reserved: number }>();
  readonly reservations = new Map<string, Reservation>();
  readonly shipments = new Map<string, Shipment>();
  readonly damages = new Map<string, DamageProtocol>();
  readonly returns = new Map<string, ReturnPickup>();

  async receive(sku: string, qty: number): Promise<StockLevel> {
    const cur = this.stock.get(sku) ?? { onHand: 0, reserved: 0 };
    cur.onHand += qty;
    this.stock.set(sku, cur);
    return level(sku, cur.onHand, cur.reserved);
  }
  async stockLevel(sku: string): Promise<StockLevel | null> {
    const s = this.stock.get(sku);
    return s ? level(sku, s.onHand, s.reserved) : null;
  }
  async reserve(sku: string, qty: number, orderRef: string, atIso: string): Promise<ReserveOutcome> {
    // Bez await miedzy sprawdzeniem a zapisem: atomowe w event loopie.
    const key = `${orderRef}|${sku}`;
    const existing = this.reservations.get(key);
    if (existing) return { kind: 'existing', reservation: existing };
    const s = this.stock.get(sku);
    const available = s ? s.onHand - s.reserved : 0;
    if (!s || available < qty) return { kind: 'insufficient', available };
    s.reserved += qty;
    const reservation: Reservation = { orderRef, sku, qty, status: 'active', createdAt: atIso };
    this.reservations.set(key, reservation);
    return { kind: 'reserved', reservation };
  }
  async reservation(orderRef: string, sku: string): Promise<Reservation | null> {
    return this.reservations.get(`${orderRef}|${sku}`) ?? null;
  }
  async insertShipment(orderRef: string, items: ShipmentItem[], atIso: string): Promise<{ shipment: Shipment; created: boolean }> {
    const existing = [...this.shipments.values()].find((s) => s.orderRef === orderRef);
    if (existing) return { shipment: existing, created: false };
    const shipment: Shipment = { id: randomUUID(), orderRef, status: 'draft', pickupRef: null, approvedBy: null, items: items.map((i) => ({ ...i })), createdAt: atIso };
    this.shipments.set(shipment.id, shipment);
    return { shipment, created: true };
  }
  async getShipment(id: string): Promise<Shipment | null> {
    return this.shipments.get(id) ?? null;
  }
  async approveShipment(id: string, by: string, pickupRef: string): Promise<Shipment | null> {
    const cur = this.shipments.get(id);
    if (!cur || cur.status !== 'draft') return null;
    const next: Shipment = { ...cur, status: 'approved', approvedBy: by, pickupRef };
    this.shipments.set(id, next);
    return next;
  }
  async setShipmentStatus(id: string, status: ShipmentStatus): Promise<Shipment | null> {
    const cur = this.shipments.get(id);
    if (!cur) return null;
    const next: Shipment = { ...cur, status };
    this.shipments.set(id, next);
    return next;
  }
  async insertDamage(shipmentId: string, evidenceRefs: string[], atIso: string): Promise<{ protocol: DamageProtocol; created: boolean }> {
    const existing = [...this.damages.values()].find((d) => d.shipmentId === shipmentId);
    if (existing) return { protocol: existing, created: false };
    const protocol: DamageProtocol = { id: randomUUID(), shipmentId, evidenceRefs: [...evidenceRefs], createdAt: atIso };
    this.damages.set(protocol.id, protocol);
    return { protocol, created: true };
  }
  async insertReturn(shipmentId: string, atIso: string): Promise<{ pickup: ReturnPickup; created: boolean }> {
    const existing = [...this.returns.values()].find((r) => r.shipmentId === shipmentId);
    if (existing) return { pickup: existing, created: false };
    const pickup: ReturnPickup = { id: randomUUID(), shipmentId, status: 'draft', pickupRef: null, approvedBy: null, createdAt: atIso };
    this.returns.set(pickup.id, pickup);
    return { pickup, created: true };
  }
  async getReturn(id: string): Promise<ReturnPickup | null> {
    return this.returns.get(id) ?? null;
  }
  async decideReturn(id: string, status: Exclude<ReturnPickupStatus, 'draft'>, by: string, pickupRef: string | null): Promise<ReturnPickup | null> {
    const cur = this.returns.get(id);
    if (!cur || cur.status !== 'draft') return null;
    const next: ReturnPickup = { ...cur, status, approvedBy: by, pickupRef };
    this.returns.set(id, next);
    return next;
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

const asLevel = (r: Record<string, unknown>): StockLevel => level(String(r['sku']), Number(r['on_hand']), Number(r['reserved']));
const asReservation = (r: Record<string, unknown>): Reservation => ({ orderRef: String(r['order_ref']), sku: String(r['sku']), qty: Number(r['qty']), status: r['status'] as Reservation['status'], createdAt: iso(r['created_at']) });
const asShipment = (r: Record<string, unknown>, items: ShipmentItem[]): Shipment => ({ id: String(r['id']), orderRef: String(r['order_ref']), status: r['status'] as ShipmentStatus, pickupRef: str(r['pickup_ref']), approvedBy: str(r['approved_by']), items, createdAt: iso(r['created_at']) });
const asReturn = (r: Record<string, unknown>): ReturnPickup => ({ id: String(r['id']), shipmentId: String(r['shipment_id']), status: r['status'] as ReturnPickupStatus, pickupRef: str(r['pickup_ref']), approvedBy: str(r['approved_by']), createdAt: iso(r['created_at']) });
const asDamage = (r: Record<string, unknown>): DamageProtocol => ({ id: String(r['id']), shipmentId: String(r['shipment_id']), evidenceRefs: (r['evidence_refs'] as string[]).map(String), createdAt: iso(r['created_at']) });

// Kod bledu Postgres: naruszenie CHECK (reserved <= on_hand) przy wyscigu dwoch rezerwacji = brak stanu.
const CHECK_VIOLATION = '23514';

/**
 * Rezerwacja w jednej instrukcji (bez transakcji po stronie klienta): INSERT ... ON CONFLICT DO NOTHING pilnuje idempotencji
 * po (order_ref, sku), UPDATE zwieksza `reserved` tylko dla faktycznie wstawionej rezerwacji. Granice stanu pilnuje CHECK w tabeli.
 */
const RESERVE_SQL = `WITH ins AS (
    INSERT INTO stock_reservations (order_ref, sku, qty, created_at)
    SELECT $3::text, $1::text, $2::integer, $4::timestamptz
    WHERE EXISTS (SELECT 1 FROM warehouse_stock WHERE sku = $1::text AND on_hand - reserved >= $2::integer)
    ON CONFLICT (order_ref, sku) DO NOTHING
    RETURNING qty
  )
  UPDATE warehouse_stock SET reserved = reserved + (SELECT qty FROM ins)
  WHERE sku = $1::text AND EXISTS (SELECT 1 FROM ins)
  RETURNING sku`;

/** Implementacja Pg (migracje 0174 i 0175); testowana na atrapie Queryable, int na serwerze testowym. */
export class PgLogisticsStore implements LogisticsStore {
  constructor(private readonly db: Queryable) {}

  async receive(sku: string, qty: number): Promise<StockLevel> {
    const r = await this.db.query(
      `INSERT INTO warehouse_stock (sku, on_hand) VALUES ($1, $2)
       ON CONFLICT (sku) DO UPDATE SET on_hand = warehouse_stock.on_hand + EXCLUDED.on_hand
       RETURNING *`,
      [sku, qty],
    );
    return asLevel(r.rows[0] as Record<string, unknown>);
  }

  async stockLevel(sku: string): Promise<StockLevel | null> {
    const r = await this.db.query('SELECT * FROM warehouse_stock WHERE sku = $1', [sku]);
    return r.rows[0] ? asLevel(r.rows[0]) : null;
  }

  async reserve(sku: string, qty: number, orderRef: string, atIso: string): Promise<ReserveOutcome> {
    try {
      const done = await this.db.query(RESERVE_SQL, [sku, qty, orderRef, atIso]);
      if (done.rows.length > 0) {
        const res = await this.reservation(orderRef, sku);
        if (res) return { kind: 'reserved', reservation: res };
      }
    } catch (e) {
      if ((e as { code?: string }).code !== CHECK_VIOLATION) throw e;
    }
    const existing = await this.reservation(orderRef, sku);
    if (existing) return { kind: 'existing', reservation: existing };
    const lvl = await this.stockLevel(sku);
    return { kind: 'insufficient', available: lvl?.available ?? 0 };
  }

  async reservation(orderRef: string, sku: string): Promise<Reservation | null> {
    const r = await this.db.query('SELECT * FROM stock_reservations WHERE order_ref = $1 AND sku = $2', [orderRef, sku]);
    return r.rows[0] ? asReservation(r.rows[0]) : null;
  }

  private async items(shipmentId: string): Promise<ShipmentItem[]> {
    const r = await this.db.query('SELECT sku, qty FROM shipment_items WHERE shipment_id = $1 ORDER BY sku', [shipmentId]);
    return r.rows.map((x) => ({ sku: String(x['sku']), qty: Number(x['qty']) }));
  }

  async insertShipment(orderRef: string, items: ShipmentItem[], atIso: string): Promise<{ shipment: Shipment; created: boolean }> {
    const ins = await this.db.query('INSERT INTO shipments (order_ref, created_at) VALUES ($1, $2) ON CONFLICT (order_ref) DO NOTHING RETURNING *', [orderRef, atIso]);
    if (ins.rows[0]) {
      const id = String(ins.rows[0]['id']);
      for (const it of items) await this.db.query('INSERT INTO shipment_items (shipment_id, sku, qty) VALUES ($1, $2, $3) ON CONFLICT (shipment_id, sku) DO NOTHING', [id, it.sku, it.qty]);
      return { shipment: asShipment(ins.rows[0], await this.items(id)), created: true };
    }
    const cur = await this.db.query('SELECT * FROM shipments WHERE order_ref = $1', [orderRef]);
    if (!cur.rows[0]) throw new Error('przesylka zniknela po konflikcie order_ref');
    return { shipment: asShipment(cur.rows[0], await this.items(String(cur.rows[0]['id']))), created: false };
  }

  async getShipment(id: string): Promise<Shipment | null> {
    const r = await this.db.query('SELECT * FROM shipments WHERE id = $1', [id]);
    return r.rows[0] ? asShipment(r.rows[0], await this.items(id)) : null;
  }

  async approveShipment(id: string, by: string, pickupRef: string): Promise<Shipment | null> {
    const r = await this.db.query(`UPDATE shipments SET status = 'approved', approved_by = $2, pickup_ref = $3 WHERE id = $1 AND status = 'draft' RETURNING *`, [id, by, pickupRef]);
    return r.rows[0] ? asShipment(r.rows[0], await this.items(id)) : null;
  }

  async setShipmentStatus(id: string, status: ShipmentStatus): Promise<Shipment | null> {
    const r = await this.db.query('UPDATE shipments SET status = $2 WHERE id = $1 RETURNING *', [id, status]);
    return r.rows[0] ? asShipment(r.rows[0], await this.items(id)) : null;
  }

  async insertDamage(shipmentId: string, evidenceRefs: string[], atIso: string): Promise<{ protocol: DamageProtocol; created: boolean }> {
    const ins = await this.db.query('INSERT INTO damage_protocols (shipment_id, evidence_refs, created_at) VALUES ($1, $2::jsonb, $3) ON CONFLICT (shipment_id) DO NOTHING RETURNING *', [shipmentId, JSON.stringify(evidenceRefs), atIso]);
    if (ins.rows[0]) return { protocol: asDamage(ins.rows[0]), created: true };
    const cur = await this.db.query('SELECT * FROM damage_protocols WHERE shipment_id = $1', [shipmentId]);
    if (!cur.rows[0]) throw new Error('protokol zniknal po konflikcie shipment_id');
    return { protocol: asDamage(cur.rows[0]), created: false };
  }

  async insertReturn(shipmentId: string, atIso: string): Promise<{ pickup: ReturnPickup; created: boolean }> {
    const ins = await this.db.query('INSERT INTO return_pickups (shipment_id, created_at) VALUES ($1, $2) ON CONFLICT (shipment_id) DO NOTHING RETURNING *', [shipmentId, atIso]);
    if (ins.rows[0]) return { pickup: asReturn(ins.rows[0]), created: true };
    const cur = await this.db.query('SELECT * FROM return_pickups WHERE shipment_id = $1', [shipmentId]);
    if (!cur.rows[0]) throw new Error('zwrot zniknal po konflikcie shipment_id');
    return { pickup: asReturn(cur.rows[0]), created: false };
  }

  async getReturn(id: string): Promise<ReturnPickup | null> {
    const r = await this.db.query('SELECT * FROM return_pickups WHERE id = $1', [id]);
    return r.rows[0] ? asReturn(r.rows[0]) : null;
  }

  async decideReturn(id: string, status: Exclude<ReturnPickupStatus, 'draft'>, by: string, pickupRef: string | null): Promise<ReturnPickup | null> {
    const r = await this.db.query(`UPDATE return_pickups SET status = $2, approved_by = $3, pickup_ref = $4 WHERE id = $1 AND status = 'draft' RETURNING *`, [id, status, by, pickupRef]);
    return r.rows[0] ? asReturn(r.rows[0]) : null;
  }
}
