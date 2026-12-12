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

export type CarrierStatus = 'requested' | 'in_transit' | 'delivered' | 'damaged' | 'unknown';

/**
 * Port przewoznika. `requestPickup` jest akcja na zewnatrz: serwis logistyki wola ja wylacznie po
 * zatwierdzeniu czlowieka (approval); sam konektor dziala w trybie draft i niczego nie wysyla do realnego przewoznika.
 */
export interface CarrierPort {
  requestPickup(req: PickupRequest): Promise<PickupReceipt>;
  getStatus(pickupRef: string): Promise<CarrierStatus>;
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
}
