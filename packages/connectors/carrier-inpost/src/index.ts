import { createHash } from 'node:crypto';
import {
  assertMode,
  ConnectorApiError,
  mapHttpError,
  withRetry,
  type Connector,
  type ConnectorMode,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type ModeGates,
  type SecretStore,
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

/** Wersja API ShipX (segment sciezki). Dokumentacja: DOCS_URL. */
export const API_VERSION = 'v1';
export const DOCS_URL = 'https://dokumentacja-inpost.atlassian.net/wiki/spaces/PL/overview';
export const PROD_BASE_URL = 'https://api-shipx-pl.easypack24.net';
export const SANDBOX_BASE_URL = 'https://sandbox-api-shipx-pl.easypack24.net';
/** Nazwa sekretu z tokenem organizacji (Bearer). */
export const TOKEN_SECRET = 'inpost:shipx:token';

/** Odbiorca w formacie ShipX (dane osobowe zostaja w serwisie zrodlowym, tu tylko przechodza do payloadu). */
export interface ShipxParty {
  company_name?: string;
  first_name?: string;
  last_name?: string;
  email?: string;
  phone?: string;
  address?: { street: string; building_number: string; city: string; post_code: string; country_code: string };
  /** Kod paczkomatu (uslugi inpost_locker_*). */
  target_point?: string;
}

/** Rozwiazuje opaque referencje adresow z `ShipmentRequest` na dane ShipX. */
export interface PartyResolver {
  recipient(ref: string): Promise<ShipxParty>;
  /** Opcjonalnie: nadawca inny niz domyslny z organizacji. */
  sender?(ref: string): Promise<ShipxParty | undefined>;
}

/** Dane zlecenia odbioru (dispatch order); `PickupRequest` ich nie niesie, wiec dostarcza je adapter. */
export interface DispatchOrderInput {
  shipmentIds: number[];
  name: string;
  phone: string;
  email: string;
  address: { street: string; building_number: string; city: string; post_code: string; country_code: string };
  comment?: string;
}

/** Magazyn idempotencji. Produkcyjnie: tabela w Postgresie (Z1); domyslnie pamiec procesu. */
export interface IdempotencyStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, shipmentId: string): Promise<void>;
}

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly m = new Map<string, string>();
  async get(key: string): Promise<string | undefined> {
    return this.m.get(key);
  }
  async set(key: string, shipmentId: string): Promise<void> {
    this.m.set(key, shipmentId);
  }
}

export interface InpostOptions {
  transport: HttpTransport;
  secrets: SecretStore;
  organizationId: string;
  parties: PartyResolver;
  mode?: ConnectorMode;
  gates?: ModeGates;
  /** Domyslna usluga ShipX, gdy `ShipmentRequest.service` puste. */
  defaultService?: string;
  /** ZPL jest tekstem (bezpieczny dla transportu tekstowego); PDF wymaga transportu binarnego (patrz docs). */
  labelFormat?: 'zpl' | 'pdf';
  idempotency?: IdempotencyStore;
  dispatch?: (req: PickupRequest) => Promise<DispatchOrderInput>;
  correlationId?: () => string;
  /** Liczba prob pobrania numerow listow po utworzeniu (ShipX nadaje je asynchronicznie). */
  trackingPollAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
  retry?: { maxAttempts: number; baseMs: number };
}

/** Wyjatek oznaczajacy blad, ktorego withRetry nie ma powtarzac. */
class NoRetry extends Error {
  constructor(public readonly inner: unknown) {
    super('no-retry');
  }
}

const STATUS_MAP: Record<string, CarrierStatus> = {
  created: 'requested',
  offers_prepared: 'requested',
  offer_selected: 'requested',
  confirmed: 'requested',
  delivered: 'delivered',
  claimed: 'damaged',
  missing: 'damaged',
  canceled: 'unknown',
  other: 'unknown',
};

/** Mapowanie statusow ShipX (lista z publicznego GET /v1/statuses) na CarrierStatus. */
export function mapShipxStatus(name: string): CarrierStatus {
  return STATUS_MAP[name] ?? 'in_transit';
}

/** Tresc z zewnatrz jest nieufna: bez znakow sterujacych, ograniczona dlugosc, nigdy nie trafia do promptu bez guardrails. */
export function sanitizeExternalText(s: unknown, max = 200): string | undefined {
  if (typeof s !== 'string') return undefined;
  const clean = s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.length > 0 ? clean.slice(0, max) : undefined;
}

interface ShipxParcel {
  id?: number | string;
  tracking_number?: string | null;
}
interface ShipxShipment {
  id: number | string;
  status?: string;
  tracking_number?: string | null;
  parcels?: ShipxParcel[];
}

/** Konektor `out`, domyslnie tryb draft: InPost ShipX (przesylki, etykiety, sledzenie). Niezweryfikowany na zywo. */
export class InpostShipxConnector implements Connector, CarrierPort {
  readonly name = 'carrier-inpost';
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  /** Payloady, ktore w trybie draft zostalyby wyslane (do podgladu i akceptacji). */
  readonly drafts = new Map<string, unknown>();
  private seq = 0;
  private readonly idem: IdempotencyStore;

  constructor(private readonly o: InpostOptions) {
    this.mode = o.mode ?? 'draft';
    assertMode(this.direction, this.mode, o.gates);
    this.idem = o.idempotency ?? new InMemoryIdempotencyStore();
  }

  async createShipment(req: ShipmentRequest): Promise<ShipmentReceipt> {
    if (req.parcels.length < 1) throw new Error('przesylka wymaga co najmniej jednej paczki');
    if (req.parcels.some((p) => !(p.weightGrams > 0))) throw new Error('waga paczki musi byc dodatnia');
    const payload = await this.buildPayload(req);

    if (this.mode !== 'execute') {
      const ref = `draft-${createHash('sha256').update(req.idempotencyKey).digest('hex').slice(0, 12)}`;
      const reused = this.drafts.has(ref);
      this.drafts.set(ref, payload);
      return { shipmentRef: ref, waybills: [], reused };
    }

    const known = await this.idem.get(req.idempotencyKey);
    if (known !== undefined) {
      const sh = await this.waitForWaybills(known, req.parcels.length);
      return { shipmentRef: known, waybills: sh, reused: true };
    }
    const res = await this.call('POST', `/${API_VERSION}/organizations/${enc(this.o.organizationId)}/shipments`, 'tworzenie przesylki', {
      body: JSON.stringify(payload),
      retryable: false,
    });
    const created = JSON.parse(res.body) as ShipxShipment;
    const id = String(created.id);
    await this.idem.set(req.idempotencyKey, id);
    const waybills = await this.waitForWaybills(id, req.parcels.length, created);
    return { shipmentRef: id, waybills, reused: false };
  }

  async getLabel(shipmentRef: string): Promise<CarrierLabel> {
    const fmt = this.o.labelFormat ?? 'zpl';
    const res = await this.call('GET', `/${API_VERSION}/shipments/${enc(shipmentRef)}/label?format=${fmt === 'pdf' ? 'Pdf' : 'Zpl'}&type=A6`, 'pobranie etykiety', {
      retryable: true,
    });
    if (res.body.length === 0) throw this.fail(500, {}, 'pobranie etykiety (pusta odpowiedz)');
    return { mime: fmt === 'pdf' ? 'application/pdf' : 'application/x-zpl', bytes: Buffer.from(res.body, fmt === 'pdf' ? 'latin1' : 'utf8') };
  }

  async track(waybill: string): Promise<TrackingEvent[]> {
    let res: HttpResponse;
    try {
      res = await this.call('GET', `/${API_VERSION}/tracking/${enc(waybill)}`, 'sledzenie', { retryable: true });
    } catch (e) {
      if (e instanceof ConnectorApiError && e.actionable.code === 'NOT_FOUND') return [];
      throw e;
    }
    const data = JSON.parse(res.body) as { tracking_details?: Array<{ status?: string; origin_status?: string; datetime?: string; agency?: string }> };
    const out: TrackingEvent[] = [];
    for (const d of data.tracking_details ?? []) {
      if (typeof d.status !== 'string' || typeof d.datetime !== 'string' || Number.isNaN(Date.parse(d.datetime))) continue;
      const ev: TrackingEvent = { at: new Date(d.datetime).toISOString(), status: mapShipxStatus(d.status), code: d.status };
      const desc = sanitizeExternalText(d.origin_status);
      if (desc !== undefined) ev.description = desc;
      const loc = sanitizeExternalText(d.agency, 80);
      if (loc !== undefined) ev.location = loc;
      out.push(ev);
    }
    return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }

  async requestPickup(req: PickupRequest): Promise<PickupReceipt> {
    if (!Number.isInteger(req.parcels) || req.parcels < 1) throw new Error('liczba paczek musi byc dodatnia calkowita');
    if (this.o.dispatch === undefined) throw new Error('brak dostawcy danych zlecenia odbioru (opcja dispatch)');
    const input = await this.o.dispatch(req);
    if (this.mode !== 'execute') {
      const ref = `draft-pickup-${createHash('sha256').update(req.idempotencyKey).digest('hex').slice(0, 12)}`;
      const reused = this.drafts.has(ref);
      this.drafts.set(ref, input);
      return { pickupRef: ref, reused };
    }
    const known = await this.idem.get(`pickup:${req.idempotencyKey}`);
    if (known !== undefined) return { pickupRef: known, reused: true };
    const res = await this.call('POST', `/${API_VERSION}/organizations/${enc(this.o.organizationId)}/dispatch_orders`, 'zlecenie odbioru', {
      body: JSON.stringify({
        shipments: input.shipmentIds,
        name: input.name,
        phone: input.phone,
        email: input.email,
        address: input.address,
        ...(input.comment !== undefined ? { comment: input.comment } : {}),
        external_customer_id: req.idempotencyKey.slice(0, 100),
      }),
      retryable: false,
    });
    const id = String((JSON.parse(res.body) as { id: number | string }).id);
    await this.idem.set(`pickup:${req.idempotencyKey}`, id);
    return { pickupRef: id, reused: false };
  }

  async getStatus(pickupRef: string): Promise<CarrierStatus> {
    if (pickupRef.startsWith('draft-')) return 'requested';
    try {
      const res = await this.call('GET', `/${API_VERSION}/dispatch_orders/${enc(pickupRef)}`, 'status odbioru', { retryable: true });
      const st = (JSON.parse(res.body) as { status?: string }).status;
      if (st === 'new' || st === 'sent' || st === 'accepted') return 'requested';
      if (st === 'done') return 'in_transit';
      return 'unknown';
    } catch (e) {
      if (e instanceof ConnectorApiError && e.actionable.code === 'NOT_FOUND') return 'unknown';
      throw e;
    }
  }

  private async buildPayload(req: ShipmentRequest): Promise<Record<string, unknown>> {
    const service = req.service ?? this.o.defaultService ?? 'inpost_courier_standard';
    const receiver = await this.o.parties.recipient(req.recipientRef);
    const { target_point, ...receiverBody } = receiver;
    const sender = this.o.parties.sender ? await this.o.parties.sender(req.senderRef) : undefined;
    const locker = service.startsWith('inpost_locker');
    if (locker && target_point === undefined) throw new Error('usluga paczkomatowa wymaga target_point');
    return {
      receiver: receiverBody,
      ...(sender !== undefined ? { sender } : {}),
      parcels: req.parcels.map((p) => ({
        weight: { amount: round3(p.weightGrams / 1000), unit: 'kg' },
        ...(p.lengthMm && p.widthMm && p.heightMm
          ? { dimensions: { length: p.lengthMm, width: p.widthMm, height: p.heightMm, unit: 'mm' } }
          : {}),
      })),
      service,
      reference: req.idempotencyKey.slice(0, 100),
      external_customer_id: req.orderRef.slice(0, 100),
      custom_attributes: locker ? { sending_method: 'dispatch_order', target_point } : { sending_method: 'dispatch_order' },
    };
  }

  /** ShipX nadaje numery listow asynchronicznie; dopytuje do skutku, bez ponownego tworzenia przesylki. */
  private async waitForWaybills(id: string, expected: number, first?: ShipxShipment): Promise<string[]> {
    const attempts = this.o.trackingPollAttempts ?? 3;
    const sleep = this.o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    let sh = first;
    for (let i = 0; i < attempts; i++) {
      if (sh === undefined) {
        const res = await this.call('GET', `/${API_VERSION}/shipments/${enc(id)}`, 'odczyt przesylki', { retryable: true });
        sh = JSON.parse(res.body) as ShipxShipment;
      }
      const w = (sh.parcels ?? []).map((p) => p.tracking_number).filter((t): t is string => typeof t === 'string' && t.length > 0);
      if (w.length >= expected) return w.slice(0, expected);
      sh = undefined;
      if (i + 1 < attempts) await sleep(1000 * 2 ** i);
    }
    throw this.fail(503, {}, `numery listow dla przesylki ${id} jeszcze nie nadane (ponow z tym samym kluczem)`);
  }

  private fail(status: number, headers: Record<string, string>, what: string): ConnectorApiError {
    const cid = this.o.correlationId?.() ?? `inpost-${++this.seq}`;
    return new ConnectorApiError(mapHttpError('InPost ShipX', status, headers, cid, what));
  }

  private async call(
    method: HttpRequest['method'],
    path: string,
    what: string,
    opt: { body?: string; retryable: boolean },
  ): Promise<HttpResponse> {
    const token = (await this.o.secrets.get(TOKEN_SECRET)).toString('utf8').trim();
    const headers: Record<string, string> = {
      authorization: `Bearer ${token}`,
      accept: 'application/json',
      ...(opt.body !== undefined ? { 'content-type': 'application/json' } : {}),
    };
    const once = async (): Promise<HttpResponse> => {
      const res = await this.o.transport.request({ method, path, headers, ...(opt.body !== undefined ? { body: opt.body } : {}) });
      if (res.status >= 200 && res.status < 300) return res;
      const err = this.fail(res.status, lower(res.headers), what);
      // Zapis bez serwerowej idempotencji: powtarzamy wylacznie 429 (zadanie odrzucone, brak skutku).
      if (!opt.retryable && err.actionable.code !== 'RATE_LIMITED') throw new NoRetry(err);
      throw err;
    };
    try {
      return await withRetry(once, { ...(this.o.retry ?? { maxAttempts: 3, baseMs: 200 }), idempotent: true, ...(this.o.sleep ? { sleep: this.o.sleep } : {}) });
    } catch (e) {
      if (e instanceof NoRetry) throw e.inner;
      throw e;
    }
  }
}

function enc(s: string): string {
  return encodeURIComponent(s);
}
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
function lower(h: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
}

export { connectorManifest } from './manifest.js';
