import { intentSubject } from '@acos/contracts';

// W47 Logistyka i magazyn: typy domenowe. Ilosci w sztukach, bez cen i walut; referencje zamowien bez danych osobowych.

/** Typy intencji approval: zlecenie odbioru u przewoznika i odbior zwrotu (decyzja zawsze czlowieka). */
export const PICKUP_INTENT_TYPE = intentSubject('logistics', 'pickup');
export const RETURN_PICKUP_INTENT_TYPE = intentSubject('logistics', 'return_pickup');
export const DAMAGE_INBOX_TYPE = 'logistics_damage';

export const SKU = /^[A-Za-z0-9._-]{1,64}$/;
export const ORDER_REF = /^[A-Za-z0-9:_./-]{1,100}$/;
export const EVIDENCE_REF = /^[A-Za-z0-9:_./-]{1,200}$/;
export const MAX_QTY = 1_000_000;

export type ShipmentStatus = 'draft' | 'approved' | 'in_transit' | 'delivered' | 'damaged';
export type ReturnPickupStatus = 'draft' | 'approved' | 'rejected';

export interface StockLevel {
  sku: string;
  onHand: number;
  reserved: number;
  /** onHand - reserved. */
  available: number;
}

export interface Reservation {
  orderRef: string;
  sku: string;
  qty: number;
  status: 'active' | 'released' | 'shipped';
  createdAt: string;
}

export type ReserveOutcome =
  | { kind: 'reserved'; reservation: Reservation }
  | { kind: 'existing'; reservation: Reservation }
  | { kind: 'insufficient'; available: number };

export interface ShipmentItem {
  sku: string;
  qty: number;
}

export interface Shipment {
  id: string;
  orderRef: string;
  status: ShipmentStatus;
  pickupRef: string | null;
  approvedBy: string | null;
  items: ShipmentItem[];
  createdAt: string;
}

export interface DamageProtocol {
  id: string;
  shipmentId: string;
  evidenceRefs: string[];
  createdAt: string;
}

export interface ReturnPickup {
  id: string;
  shipmentId: string;
  status: ReturnPickupStatus;
  pickupRef: string | null;
  approvedBy: string | null;
  createdAt: string;
}

export interface Actor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export type LogisticsErrorCode = 'NOT_FOUND' | 'FORBIDDEN' | 'INVALID' | 'INSUFFICIENT_STOCK' | 'NO_RESERVATION' | 'CONFLICT' | 'NOT_APPROVED' | 'ALREADY_DECIDED' | 'CARRIER_FAILED';

export class LogisticsError extends Error {
  constructor(
    readonly code: LogisticsErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'LogisticsError';
  }
}
