import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import { pickupIdempotencyKey, type CarrierPort } from '@acos/connector-carrier';
import type { InboxSink } from '../policy/engine.js';
import type { LogisticsStore } from './store.js';
import {
  DAMAGE_INBOX_TYPE,
  EVIDENCE_REF,
  LogisticsError,
  MAX_QTY,
  ORDER_REF,
  PICKUP_INTENT_TYPE,
  RETURN_PICKUP_INTENT_TYPE,
  SKU,
  type Actor,
  type DamageProtocol,
  type ReturnPickup,
  type ReserveOutcome,
  type Shipment,
  type ShipmentItem,
  type StockLevel,
} from './types.js';
import { refHash } from '../audit/meta.js';

/** Agent (system) odpowiedzialny za logistyke; w audycie i pozycjach inboxu. */
export const LOGISTICS_AGENT_ID = '00000000-0000-4000-8000-000000000d03';

export interface LogisticsServiceDeps {
  store: LogisticsStore;
  clock: Clock;
  audit: AuditSink;
  inbox: InboxSink;
  carrier: CarrierPort;
}

const isoOf = (d: Date): string => d.toISOString();
const validQty = (n: number): boolean => Number.isInteger(n) && n >= 1 && n <= MAX_QTY;

/**
 * Logistyka i magazyn: rezerwacje atomowe i idempotentne, przesylka i zwrot jako szkice.
 * Przewoznik jest wolany WYLACZNIE po decyzji czlowieka (approveShipment, decideReturnPickup); agent dostaje FORBIDDEN.
 */
export class LogisticsService {
  constructor(private readonly d: LogisticsServiceDeps) {}

  private human(actor: Actor, what: string): void {
    if (actor.kind !== 'human') throw new LogisticsError('FORBIDDEN', `${what} zatwierdza tylko czlowiek.`);
  }

  async stockLevel(sku: string): Promise<StockLevel> {
    if (!SKU.test(sku)) throw new LogisticsError('INVALID', 'Niepoprawny SKU.');
    const s = await this.d.store.stockLevel(sku);
    if (!s) throw new LogisticsError('NOT_FOUND', 'Nie ma takiego SKU w magazynie.');
    return s;
  }

  async receiveStock(actor: Actor, sku: string, qty: number): Promise<StockLevel> {
    if (actor.kind === 'agent') throw new LogisticsError('FORBIDDEN', 'Przyjecie towaru ksieguje czlowiek lub system.');
    if (!SKU.test(sku) || !validQty(qty)) throw new LogisticsError('INVALID', 'Niepoprawny SKU lub ilosc.');
    const lvl = await this.d.store.receive(sku, qty);
    await this.d.audit.append({ actor, action: 'logistics.stock.received', meta: { subject_id: sku, qty } });
    return lvl;
  }

  /** Rezerwacja idempotentna po (orderRef, sku); ponad stan = INSUFFICIENT_STOCK, stan nigdy nie spada ponizej zera. */
  async reserve(actor: Actor, sku: string, qty: number, orderRef: string): Promise<{ outcome: ReserveOutcome['kind']; created: boolean }> {
    if (!SKU.test(sku) || !ORDER_REF.test(orderRef) || !validQty(qty)) throw new LogisticsError('INVALID', 'Niepoprawny SKU, zamowienie lub ilosc.');
    const out = await this.d.store.reserve(sku, qty, orderRef, isoOf(this.d.clock.now()));
    if (out.kind === 'insufficient') throw new LogisticsError('INSUFFICIENT_STOCK', 'Brak wystarczajacego stanu magazynowego.');
    if (out.kind === 'existing' && out.reservation.qty !== qty) throw new LogisticsError('CONFLICT', 'Rezerwacja tego zamowienia istnieje z inna iloscia.');
    if (out.kind === 'reserved') await this.d.audit.append({ actor, action: 'logistics.stock.reserved', meta: { subject_id: orderRef, sku, qty } });
    return { outcome: out.kind, created: out.kind === 'reserved' };
  }

  /** Szkic przesylki z aktywnych rezerwacji + pozycja inboxu. Przewoznik NIE jest wolany. Idempotentne po orderRef. */
  async createShipment(actor: Actor, orderRef: string, items: ShipmentItem[]): Promise<{ shipment: Shipment; created: boolean }> {
    if (!ORDER_REF.test(orderRef) || items.length < 1 || items.length > 100) throw new LogisticsError('INVALID', 'Niepoprawne zamowienie lub pozycje.');
    const seen = new Set<string>();
    for (const it of items) {
      if (!SKU.test(it.sku) || !validQty(it.qty) || seen.has(it.sku)) throw new LogisticsError('INVALID', 'Niepoprawna pozycja przesylki.');
      seen.add(it.sku);
      const r = await this.d.store.reservation(orderRef, it.sku);
      if (!r || r.status !== 'active' || r.qty !== it.qty) throw new LogisticsError('NO_RESERVATION', 'Brak aktywnej rezerwacji dla pozycji przesylki.');
    }
    const res = await this.d.store.insertShipment(orderRef, items, isoOf(this.d.clock.now()));
    if (res.created) {
      await this.d.audit.append({ actor, action: 'logistics.shipment.drafted', meta: { subject_id: res.shipment.id, ref_hash: refHash(orderRef) } });
      await this.d.inbox.enqueue({
        intentId: randomUUID(),
        agentId: LOGISTICS_AGENT_ID,
        type: PICKUP_INTENT_TYPE,
        requiresContentPreview: true,
        payload: { shipment_id: res.shipment.id, order_ref: orderRef, items },
        taint: 'internal',
      });
    }
    return res;
  }

  async getShipment(id: string): Promise<Shipment> {
    const s = await this.d.store.getShipment(id);
    if (!s) throw new LogisticsError('NOT_FOUND', 'Nie ma takiej przesylki.');
    return s;
  }

  /** Zatwierdzenie czlowieka: dopiero tu wolany jest przewoznik (klucz idempotencji = orderRef + rodzaj). */
  async approveShipment(actor: Actor, shipmentId: string): Promise<Shipment> {
    this.human(actor, 'Zlecenie odbioru');
    const cur = await this.getShipment(shipmentId);
    if (cur.status !== 'draft') throw new LogisticsError('ALREADY_DECIDED', 'Przesylka jest juz rozstrzygnieta.');
    let pickupRef: string;
    try {
      const receipt = await this.d.carrier.requestPickup({
        orderRef: cur.orderRef,
        kind: 'outbound',
        parcels: cur.items.length,
        idempotencyKey: pickupIdempotencyKey(cur.orderRef, 'outbound'),
      });
      pickupRef = receipt.pickupRef;
    } catch {
      throw new LogisticsError('CARRIER_FAILED', 'Przewoznik odrzucil lub nie przyjal zlecenia.');
    }
    const done = await this.d.store.approveShipment(shipmentId, actor.id, pickupRef);
    if (!done) throw new LogisticsError('ALREADY_DECIDED', 'Przesylka jest juz rozstrzygnieta.');
    await this.d.audit.append({ actor, action: 'logistics.shipment.approved', meta: { subject_id: done.id, ref_hash: refHash(done.orderRef) } });
    return done;
  }

  /** Odswiezenie statusu u przewoznika (tylko odczyt); przesylka musi byc zatwierdzona. */
  async refreshStatus(actor: Actor, shipmentId: string): Promise<Shipment> {
    const cur = await this.getShipment(shipmentId);
    if (cur.status === 'draft' || cur.pickupRef === null) throw new LogisticsError('NOT_APPROVED', 'Przesylka nie zostala zatwierdzona.');
    const st = await this.d.carrier.getStatus(cur.pickupRef);
    if (st === 'in_transit' || st === 'delivered' || st === 'damaged') {
      if (st === cur.status) return cur;
      const next = await this.d.store.setShipmentStatus(shipmentId, st);
      await this.d.audit.append({ actor, action: 'logistics.shipment.status', meta: { subject_id: shipmentId, status: st } });
      return next ?? cur;
    }
    return cur;
  }

  /** Protokol szkody: 1-20 referencji dowodow, idempotentny per przesylka; zwraca uwage czlowieka w inboxie. */
  async recordDamageProtocol(actor: Actor, shipmentId: string, evidenceRefs: string[]): Promise<{ protocol: DamageProtocol; created: boolean }> {
    if (evidenceRefs.length < 1 || evidenceRefs.length > 20 || evidenceRefs.some((e) => !EVIDENCE_REF.test(e))) throw new LogisticsError('INVALID', 'Wymagane 1-20 poprawnych referencji dowodow.');
    const s = await this.getShipment(shipmentId);
    if (s.status === 'draft') throw new LogisticsError('NOT_APPROVED', 'Szkoda dotyczy tylko zatwierdzonej przesylki.');
    const res = await this.d.store.insertDamage(shipmentId, evidenceRefs, isoOf(this.d.clock.now()));
    if (res.created) {
      await this.d.store.setShipmentStatus(shipmentId, 'damaged');
      await this.d.audit.append({ actor, action: 'logistics.damage.recorded', meta: { subject_id: res.protocol.id, shipment_id: shipmentId, evidence_count: evidenceRefs.length } });
      await this.d.inbox.enqueue({
        intentId: randomUUID(),
        agentId: LOGISTICS_AGENT_ID,
        type: DAMAGE_INBOX_TYPE,
        requiresContentPreview: false,
        payload: { protocol_id: res.protocol.id, shipment_id: shipmentId, order_ref: s.orderRef },
        taint: 'internal',
      });
    }
    return res;
  }

  /** Szkic odbioru zwrotu + pozycja inboxu; przewoznik NIE jest wolany. Idempotentne per przesylka. */
  async scheduleReturnPickup(actor: Actor, shipmentId: string): Promise<{ pickup: ReturnPickup; created: boolean }> {
    const s = await this.getShipment(shipmentId);
    if (s.status !== 'delivered' && s.status !== 'damaged') throw new LogisticsError('NOT_APPROVED', 'Zwrot mozliwy po dostarczeniu lub szkodzie.');
    const res = await this.d.store.insertReturn(shipmentId, isoOf(this.d.clock.now()));
    if (res.created) {
      await this.d.audit.append({ actor, action: 'logistics.return.drafted', meta: { subject_id: res.pickup.id, shipment_id: shipmentId } });
      await this.d.inbox.enqueue({
        intentId: randomUUID(),
        agentId: LOGISTICS_AGENT_ID,
        type: RETURN_PICKUP_INTENT_TYPE,
        requiresContentPreview: true,
        payload: { return_id: res.pickup.id, shipment_id: shipmentId, order_ref: s.orderRef },
        taint: 'internal',
      });
    }
    return res;
  }

  /** Decyzja czlowieka; przewoznik wolany tylko przy approved. */
  async decideReturnPickup(actor: Actor, returnId: string, decision: 'approved' | 'rejected'): Promise<ReturnPickup> {
    this.human(actor, 'Odbior zwrotu');
    const cur = await this.d.store.getReturn(returnId);
    if (!cur) throw new LogisticsError('NOT_FOUND', 'Nie ma takiego zwrotu.');
    if (cur.status !== 'draft') throw new LogisticsError('ALREADY_DECIDED', 'Zwrot jest juz rozstrzygniety.');
    let pickupRef: string | null = null;
    if (decision === 'approved') {
      const s = await this.getShipment(cur.shipmentId);
      try {
        const receipt = await this.d.carrier.requestPickup({
          orderRef: s.orderRef,
          kind: 'return',
          parcels: s.items.length,
          idempotencyKey: pickupIdempotencyKey(s.orderRef, 'return'),
        });
        pickupRef = receipt.pickupRef;
      } catch {
        throw new LogisticsError('CARRIER_FAILED', 'Przewoznik odrzucil lub nie przyjal zlecenia.');
      }
    }
    const done = await this.d.store.decideReturn(returnId, decision, actor.id, pickupRef);
    if (!done) throw new LogisticsError('ALREADY_DECIDED', 'Zwrot jest juz rozstrzygniety.');
    await this.d.audit.append({ actor, action: decision === 'approved' ? 'logistics.return.approved' : 'logistics.return.rejected', meta: { subject_id: done.id, shipment_id: done.shipmentId } });
    return done;
  }
}
