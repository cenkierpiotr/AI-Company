import { createHash } from 'node:crypto';
import { assertMode, type Connector } from '@acos/connector-sdk';

/** Zlecenie odbioru u przewoznika (przesylka wychodzaca albo zwrot). Bez cen i danych osobowych. */
export interface PickupRequest {
  orderRef: string;
  kind: 'outbound' | 'return';
  /** Liczba paczek (sztuk); przewoznik wymaga jej do planu odbioru. */
  parcels: number;
  idempotencyKey: string;
}

export interface PickupReceipt {
  pickupRef: string;
  /** true, gdy ten sam klucz idempotencji zwrocil istniejace zlecenie. */
  reused: boolean;
}

/** Zlecenie utworzenia przesylki (etykiety). Adres jako opaque referencja (dane osobowe zostaja w serwisie zrodlowym). */
export interface ShipmentRequest {
  orderRef: string;
  /** Referencje adresu nadawcy i odbiorcy rozwiazywane przez adapter; bez danych osobowych w typie. */
  senderRef: string;
  recipientRef: string;
  parcels: Array<{ weightGrams: number; lengthMm?: number; widthMm?: number; heightMm?: number }>;
  /** Kod uslugi przewoznika (np. standard, paczkomat); opcjonalny. */
  service?: string;
  idempotencyKey: string;
}

export interface ShipmentReceipt {
  shipmentRef: string;
  /** Numery listow przewozowych, po jednym na paczke. */
  waybills: string[];
  /** true, gdy ten sam klucz idempotencji zwrocil istniejaca przesylke. */
  reused: boolean;
}

export interface CarrierLabel {
  mime: string;
  bytes: Uint8Array;
}

export interface TrackingEvent {
  /** ISO 8601. */
  at: string;
  status: CarrierStatus;
  /** Kod zdarzenia po stronie przewoznika. */
  code: string;
  description?: string;
  location?: string;
}

export type CarrierStatus = 'requested' | 'in_transit' | 'delivered' | 'damaged' | 'unknown';

/**
 * Port przewoznika. `requestPickup` jest akcja na zewnatrz: serwis logistyki wola ja wylacznie po
 * zatwierdzeniu czlowieka (approval); sam konektor dziala w trybie draft i niczego nie wysyla do realnego przewoznika.
 */
export interface CarrierPort {
  requestPickup(req: PickupRequest): Promise<PickupReceipt>;
  getStatus(pickupRef: string): Promise<CarrierStatus>;
  /** Akcja na zewnatrz: tylko po zatwierdzeniu czlowieka. Idempotentna po `idempotencyKey`. */
  createShipment(req: ShipmentRequest): Promise<ShipmentReceipt>;
  /** Etykieta przesylki (PDF/ZPL); `mime` opisuje format. Rzuca dla nieznanej przesylki. */
  getLabel(shipmentRef: string): Promise<CarrierLabel>;
  /** Historia zdarzen listu przewozowego, rosnaco po czasie; pusta tablica dla nieznanego numeru. */
  track(waybill: string): Promise<TrackingEvent[]>;
}

export function pickupIdempotencyKey(orderRef: string, kind: PickupRequest['kind']): string {
  return createHash('sha256').update(`${orderRef}|${kind}`).digest('hex');
}

/** Adapter fake: pamiec procesu, statusy ustawiane w testach (`setStatus`). Tryb draft, kierunek out. */
export class FakeCarrierConnector implements Connector, CarrierPort {
  readonly name = 'carrier';
  readonly direction = 'out' as const;
  readonly mode = 'draft' as const;
  readonly pickups = new Map<string, { req: PickupRequest; status: CarrierStatus }>();
  private readonly byKey = new Map<string, string>();
  readonly shipments = new Map<string, { req: ShipmentRequest; waybills: string[]; events: TrackingEvent[] }>();
  private readonly shipByKey = new Map<string, string>();
  private seq = 0;

  constructor() {
    assertMode(this.direction, this.mode);
  }

  async requestPickup(req: PickupRequest): Promise<PickupReceipt> {
    if (!Number.isInteger(req.parcels) || req.parcels < 1) throw new Error('liczba paczek musi byc dodatnia calkowita');
    const existing = this.byKey.get(req.idempotencyKey);
    if (existing !== undefined) return { pickupRef: existing, reused: true };
    const pickupRef = `pickup-${++this.seq}`;
    this.pickups.set(pickupRef, { req, status: 'requested' });
    this.byKey.set(req.idempotencyKey, pickupRef);
    return { pickupRef, reused: false };
  }

  async getStatus(pickupRef: string): Promise<CarrierStatus> {
    return this.pickups.get(pickupRef)?.status ?? 'unknown';
  }

  setStatus(pickupRef: string, status: CarrierStatus): void {
    const p = this.pickups.get(pickupRef);
    if (p === undefined) throw new Error('nieznane zlecenie odbioru');
    p.status = status;
  }

  async createShipment(req: ShipmentRequest): Promise<ShipmentReceipt> {
    if (req.parcels.length < 1) throw new Error('przesylka wymaga co najmniej jednej paczki');
    if (req.parcels.some((p) => !(p.weightGrams > 0))) throw new Error('waga paczki musi byc dodatnia');
    const existing = this.shipByKey.get(req.idempotencyKey);
    if (existing !== undefined) return { shipmentRef: existing, waybills: this.shipments.get(existing)!.waybills, reused: true };
    const shipmentRef = `ship-${++this.seq}`;
    const waybills = req.parcels.map((_, i) => `WB-${this.seq}-${i + 1}`);
    const events: TrackingEvent[] = [{ at: new Date(0).toISOString(), status: 'requested', code: 'CREATED' }];
    this.shipments.set(shipmentRef, { req, waybills, events });
    this.shipByKey.set(req.idempotencyKey, shipmentRef);
    return { shipmentRef, waybills, reused: false };
  }

  async getLabel(shipmentRef: string): Promise<CarrierLabel> {
    if (!this.shipments.has(shipmentRef)) throw new Error('nieznana przesylka');
    return { mime: 'application/pdf', bytes: new TextEncoder().encode(`%PDF-fake ${shipmentRef}`) };
  }

  async track(waybill: string): Promise<TrackingEvent[]> {
    for (const s of this.shipments.values()) if (s.waybills.includes(waybill)) return [...s.events];
    return [];
  }

  addTrackingEvent(waybill: string, ev: TrackingEvent): void {
    for (const s of this.shipments.values()) {
      if (s.waybills.includes(waybill)) {
        s.events.push(ev);
        return;
      }
    }
    throw new Error('nieznany list przewozowy');
  }
}
export { connectorManifest } from './manifest.js';
