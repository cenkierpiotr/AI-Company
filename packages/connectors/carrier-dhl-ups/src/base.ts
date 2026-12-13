import { randomUUID } from 'node:crypto';
import {
  ConnectorApiError,
  assertMode,
  mapHttpError,
  withRetry,
  type Connector,
  type ConnectorMode,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type ModeGates,
} from '@acos/connector-sdk';
import type {
  CarrierLabel,
  CarrierPort,
  CarrierStatus,
  PickupReceipt,
  PickupRequest,
  ShipmentReceipt,
  ShipmentRequest,
  TrackingEvent,
} from '@acos/connector-carrier';

/** Adres w formacie wymaganym przez przewoznika. Dane osobowe zyja tylko tutaj, nie w ShipmentRequest. */
export interface CarrierAddress {
  name: string;
  company?: string;
  street: string;
  houseNumber?: string;
  postalCode: string;
  city: string;
  /** ISO 3166-1 alpha-2. */
  countryCode: string;
  phone?: string;
  email?: string;
}

/** Rozwiazuje opaque referencje adresu z ShipmentRequest (senderRef/recipientRef). */
export type AddressResolver = (ref: string) => Promise<CarrierAddress>;

export interface CarrierClientOptions {
  /** Domyslnie draft. `execute` wymaga `gates.executeAllowed === true` (assertMode). */
  mode?: ConnectorMode;
  gates?: ModeGates;
  resolveAddress: AddressResolver;
  /** Wstrzykiwane w testach (retry bez realnego czekania). */
  sleep?: (ms: number) => Promise<void>;
}

export type ReadSecret = (name: string) => Promise<string>;

export function secretReader(store: { get(name: string): Promise<Buffer> }): ReadSecret {
  return async (name) => (await store.get(name)).toString('utf8');
}

/** Wynik wywolania create po stronie przewoznika (przed deduplikacja i cache etykiet). */
export interface CreatedShipment {
  shipmentRef: string;
  waybills: string[];
  /** Etykiety w kolejnosci paczek. */
  labels: CarrierLabel[];
}

/**
 * Wspolna czesc klientow HTTP przewoznikow: tryb draft/execute, deduplikacja po kluczu idempotencji
 * (przewoznicy nie maja naglowka idempotencji, wiec dedup jest po stronie klienta), cache etykiet
 * z odpowiedzi create (DHL i UPS zwracaja etykiete tylko przy tworzeniu), mapowanie bledow.
 * Zlecenie odbioru jest lokalne (bez ruchu sieciowego): API DHL/UPS wymaga danych, ktorych
 * `PickupRequest` nie niesie; zleca sie je w portalu przewoznika (patrz docs).
 */
export abstract class HttpCarrierBase implements Connector, CarrierPort {
  abstract readonly name: string;
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  protected readonly gates: ModeGates;
  private readonly byKey = new Map<string, Promise<ShipmentReceipt>>();
  private readonly labels = new Map<string, CarrierLabel[]>();
  private readonly pickupByKey = new Map<string, { ref: string; status: CarrierStatus }>();
  private readonly pickupByRef = new Map<string, CarrierStatus>();
  private pickupSeq = 0;

  protected constructor(
    protected readonly http: HttpTransport,
    protected readonly opts: CarrierClientOptions,
  ) {
    this.mode = opts.mode ?? 'draft';
    this.gates = opts.gates ?? {};
    assertMode(this.direction, this.mode, this.gates);
  }

  /** Utworzenie przesylki u przewoznika (mode execute) albo tylko walidacja (mode draft). */
  protected abstract create(req: ShipmentRequest, validateOnly: boolean): Promise<CreatedShipment | null>;
  protected abstract fetchTracking(waybill: string): Promise<TrackingEvent[]>;

  async requestPickup(req: PickupRequest): Promise<PickupReceipt> {
    if (!Number.isInteger(req.parcels) || req.parcels < 1) throw new Error('liczba paczek musi byc dodatnia calkowita');
    const existing = this.pickupByKey.get(req.idempotencyKey);
    if (existing !== undefined) return { pickupRef: existing.ref, reused: true };
    const ref = `pickup-${++this.pickupSeq}`;
    this.pickupByKey.set(req.idempotencyKey, { ref, status: 'requested' });
    this.pickupByRef.set(ref, 'requested');
    return { pickupRef: ref, reused: false };
  }

  /** Status wyliczony z ostatniego zdarzenia sledzenia; `ref` to numer listu przewozowego albo zlecenia odbioru. */
  async getStatus(ref: string): Promise<CarrierStatus> {
    const local = this.pickupByRef.get(ref);
    if (local !== undefined) return local;
    const ev = await this.track(ref);
    return ev.length === 0 ? 'unknown' : ev[ev.length - 1]!.status;
  }

  createShipment(req: ShipmentRequest): Promise<ShipmentReceipt> {
    if (req.parcels.length < 1) return Promise.reject(new Error('przesylka wymaga co najmniej jednej paczki'));
    if (req.parcels.some((p) => !(p.weightGrams > 0))) return Promise.reject(new Error('waga paczki musi byc dodatnia'));
    const existing = this.byKey.get(req.idempotencyKey);
    if (existing) return existing.then((r) => ({ ...r, reused: true }));
    const run = this.runCreate(req);
    this.byKey.set(req.idempotencyKey, run);
    // Porazka zwalnia klucz: powtorzenie jest decyzja wywolujacego (timeout bywa niejednoznaczny).
    run.catch(() => {
      if (this.byKey.get(req.idempotencyKey) === run) this.byKey.delete(req.idempotencyKey);
    });
    return run;
  }

  private async runCreate(req: ShipmentRequest): Promise<ShipmentReceipt> {
    if (this.mode === 'draft') {
      await this.create(req, true);
      return { shipmentRef: `draft:${req.idempotencyKey}`, waybills: [], reused: false };
    }
    const created = await this.create(req, false);
    if (created === null) throw new Error('przewoznik nie zwrocil przesylki');
    this.labels.set(created.shipmentRef, created.labels);
    created.waybills.forEach((w, i) => {
      const l = created.labels[i];
      if (l) this.labels.set(w, [l]);
    });
    return { shipmentRef: created.shipmentRef, waybills: created.waybills, reused: false };
  }

  async getLabel(shipmentRef: string): Promise<CarrierLabel> {
    const all = await this.getLabels(shipmentRef);
    return all[0]!;
  }

  /** Wszystkie etykiety przesylki (po jednej na paczke). Dostepne tylko dla przesylek utworzonych przez ten egzemplarz. */
  async getLabels(shipmentRef: string): Promise<CarrierLabel[]> {
    const l = this.labels.get(shipmentRef);
    if (!l || l.length === 0) throw new Error('nieznana przesylka (etykieta jest dostepna tylko z odpowiedzi create)');
    return l;
  }

  async track(waybill: string): Promise<TrackingEvent[]> {
    const events = await this.fetchTracking(waybill);
    return [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }

  /**
   * Wywolanie HTTP z mapowaniem bledow. Odczyty (retry=true) sa powtarzane po 429/5xx/timeout.
   * Zapisy (retry=false) sa powtarzane wylacznie po 429: zadanie odrzucone, brak skutku po stronie
   * przewoznika, wiec powtorzenie nie stworzy drugiej przesylki (Review Focus: dwa razy to samo = jeden skutek).
   */
  protected async call(req: HttpRequest, what: string, service: string, retry: boolean): Promise<HttpResponse> {
    const once = async (): Promise<HttpResponse> => {
      const res = await this.http.request(req);
      if (res.status >= 200 && res.status < 300) return res;
      const err = new ConnectorApiError(mapHttpError(service, res.status, res.headers, randomUUID(), what));
      if (!retry && err.actionable.code !== 'RATE_LIMITED') throw new NoRetry(err);
      throw err;
    };
    try {
      return await withRetry(once, { maxAttempts: 3, baseMs: 200, idempotent: true, ...(this.opts.sleep ? { sleep: this.opts.sleep } : {}) });
    } catch (e) {
      if (e instanceof NoRetry) throw e.inner;
      throw e;
    }
  }
}

/** Blad, ktorego withRetry nie powtarza (zapis po porazce innej niz 429). */
class NoRetry extends Error {
  constructor(public readonly inner: unknown) {
    super('no-retry');
  }
}

export function parseJson<T>(res: HttpResponse, service: string, what: string): T {
  try {
    return JSON.parse(res.body) as T;
  } catch {
    throw new ConnectorApiError(mapHttpError(service, 502, {}, randomUUID(), `${what}: odpowiedz nie jest JSON`));
  }
}

export function bytesFromBase64(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

/**
 * Kontrakt portu wymaga jednego listu na paczke. DHL i UPS zwracaja pojedynczy trackingNumber
 * na przesylke; adapter rozkłada go na per-parcel waybill (pierwszy = trackingNumber, reszta
 * `trackingNumber-N`). Unikalne, deterministyczne dla tej samej przesylki.
 */
export function perParcelWaybills(head: string, count: number): string[] {
  if (head.length === 0) return Array.from({ length: count }, (_, i) => `WB-${i + 1}`);
  return Array.from({ length: count }, (_, i) => (i === 0 ? head : `${head}-${i + 1}`));
}

/** Tresc z zewnatrz (opisy zdarzen sledzenia) jest nieufna: bez znakow sterujacych, ograniczona dlugosc. */
export function sanitizeExternalText(s: unknown, max = 200): string | undefined {
  if (typeof s !== 'string') return undefined;
  const clean = s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.length > 0 ? clean.slice(0, max) : undefined;
}

/** Etykieta z odpowiedzi create: decode base64, albo syntetyczny ZPL z numeru listu (fallback). */
export function labelFromResponse(content: string, format: string | undefined, fallbackWaybill: string): CarrierLabel {
  if (content.length > 0) {
    return { mime: format === 'PDF' ? 'application/pdf' : 'application/x-zpl', bytes: bytesFromBase64(content) };
  }
  return { mime: 'application/x-zpl', bytes: new TextEncoder().encode(`^XA^FD${fallbackWaybill}^FS^XZ`) };
}
