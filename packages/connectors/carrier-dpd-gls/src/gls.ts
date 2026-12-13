import {
  assertMode,
  ConnectorApiError,
  type Connector,
  type ConnectorMode,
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
import {
  fail,
  guardedCall,
  InMemoryIdempotencyStore,
  lowerHeaders,
  pickupStatus,
  recordPickup,
  sanitizeExternalText,
  shortHash,
  validateShipment,
  type CallContext,
  type IdempotencyStore,
} from './common.js';

/** Wersja dokumentacji GLS ShipIT REST, wg ktorej zbudowano klienta. */
export const GLS_API_VERSION = '5.2.5';
export const GLS_DOCS_URL = 'https://shipit.gls-group.eu/documentation/webservices/5_2_5/WS-REST-API/index.html';
/** Typy medii wymagane przez ShipIT (Accept i Content-Type). */
export const GLS_CONTENT_TYPE = 'application/glsVersion1+json';
export const GLS_ACCEPT = 'application/glsVersion1+json, application/json';
export const GLS_SHIPMENTS_PATH = '/backend/rs/shipments';
export const GLS_TRACKING_PATH = '/backend/rs/tracking';
export const GLS_SECRETS = { user: 'gls:user', password: 'gls:password', contactId: 'gls:contactId' } as const;

/** Odbiorca w formacie ShipIT (dane osobowe zostaja w serwisie zrodlowym, tu tylko przechodza do payloadu). */
export interface GlsParty {
  Name1: string;
  Name2?: string;
  CountryCode: string;
  ZIPCode: string;
  City: string;
  Street: string;
  StreetNumber?: string;
  eMail?: string;
  MobilePhoneNumber?: string;
}

export interface GlsPartyResolver {
  recipient(ref: string): Promise<GlsParty>;
}

export interface GlsOptions {
  transport: HttpTransport;
  secrets: SecretStore;
  parties: GlsPartyResolver;
  mode?: ConnectorMode;
  gates?: ModeGates;
  /** PDF dziala tylko dla przesylki jednopaczkowej (dokument PDF nie jest sklejany); domyslnie ZPL. */
  labelFormat?: 'zpl' | 'pdf';
  idempotency?: IdempotencyStore;
  correlationId?: () => string;
  sleep?: (ms: number) => Promise<void>;
  retry?: { maxAttempts: number; baseMs: number };
}

const STATUS_MAP: Record<string, CarrierStatus> = {
  DATA_RECEIVED: 'requested',
  PICKUP: 'in_transit',
  HUB: 'in_transit',
  IN_DELIVERY: 'in_transit',
  DELIVERED: 'delivered',
  CANCELLED: 'unknown',
};
/** Statusy sledzenia GLS (lista z dokumentacji "Track your parcels"). Nieznany kod to tranzyt. */
export function mapGlsStatus(code: string): CarrierStatus {
  return STATUS_MAP[code] ?? 'in_transit';
}

interface GlsCreated {
  CreatedShipment?: { ParcelData?: Array<{ TrackID?: string }> };
}
interface GlsReprint {
  CreatedShipment?: { PrintData?: Array<{ Data?: string; LabelFormat?: string }> };
  PrintData?: Array<{ Data?: string; LabelFormat?: string }>;
}
interface GlsDetail {
  UnitDetail?: { History?: Array<{ Date?: string; StatusCode?: string; Description?: string; Location?: string }> };
}

/** Konektor `out`, domyslnie tryb draft: GLS ShipIT REST (backend, Basic). Niezweryfikowany na zywo. */
export class GlsConnector implements Connector, CarrierPort {
  readonly name = 'carrier-gls';
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  readonly drafts = new Map<string, unknown>();
  private seq = 0;
  private readonly idem: IdempotencyStore;

  constructor(private readonly o: GlsOptions) {
    this.mode = o.mode ?? 'draft';
    assertMode(this.direction, this.mode, o.gates);
    this.idem = o.idempotency ?? new InMemoryIdempotencyStore();
  }

  async createShipment(req: ShipmentRequest): Promise<ShipmentReceipt> {
    validateShipment(req);
    const product = (req.service ?? 'PARCEL').toUpperCase();
    if (product !== 'PARCEL' && product !== 'EXPRESS') throw new Error(`nieobslugiwana usluga GLS: ${req.service}`);
    const consignee = await this.o.parties.recipient(req.recipientRef);

    if (this.mode !== 'execute') {
      const ref = `draft-${shortHash(req.idempotencyKey)}`;
      const reused = this.drafts.has(ref);
      this.drafts.set(ref, { product, orderRef: req.orderRef, parcels: req.parcels.length });
      return { shipmentRef: ref, waybills: [], reused };
    }

    const known = await this.idem.get(req.idempotencyKey);
    if (known !== undefined) {
      const k = JSON.parse(known) as { ref: string; waybills: string[] };
      return { shipmentRef: k.ref, waybills: k.waybills, reused: true };
    }
    const contactId = (await this.o.secrets.get(GLS_SECRETS.contactId)).toString('utf8').trim();
    const payload = {
      Shipment: {
        ShipmentReference: [req.idempotencyKey.slice(0, 40)],
        Product: product,
        Consignee: { Address: consignee },
        Shipper: { ContactID: contactId },
        ShipmentUnit: req.parcels.map((p, i) => ({
          ShipmentUnitReference: [`${shortHash(req.idempotencyKey)}-${i + 1}`],
          Weight: Math.round(p.weightGrams) / 1000,
        })),
      },
      PrintingOptions: { ReturnLabels: { TemplateSet: 'NONE', LabelFormat: 'PDF' } },
      ReturnOptions: { ReturnPrintData: false, ReturnRoutingInfo: false },
    };
    const res = await this.call('POST', GLS_SHIPMENTS_PATH, 'tworzenie przesylki', false, JSON.stringify(payload));
    const parsed = safeJson<GlsCreated>(res.body);
    const waybills = (parsed?.CreatedShipment?.ParcelData ?? []).map((p) => p.TrackID).filter((t): t is string => typeof t === 'string' && t.length > 0);
    if (waybills.length !== req.parcels.length) throw fail(this.ctx(), 502, 'tworzenie przesylki: niezgodna liczba listow przewozowych');
    const ref = waybills.join(',');
    await this.idem.set(req.idempotencyKey, JSON.stringify({ ref, waybills }));
    return { shipmentRef: ref, waybills, reused: false };
  }

  async getLabel(shipmentRef: string): Promise<CarrierLabel> {
    const ids = shipmentRef.split(',');
    if (ids.length === 0 || ids.some((i) => !/^[A-Za-z0-9]{8}$/.test(i))) throw new Error('nieznana przesylka GLS (oczekiwano TrackID)');
    const pdf = this.o.labelFormat === 'pdf';
    if (pdf && ids.length > 1) throw new Error('etykieta PDF tylko dla przesylki jednopaczkowej (uzyj ZPL)');
    const chunks: Buffer[] = [];
    for (const id of ids) {
      const body = {
        TrackID: id,
        PrintingOptions: { ReturnLabels: pdf ? { TemplateSet: 'NONE', LabelFormat: 'PDF' } : { TemplateSet: 'ZPL_200', LabelFormat: 'ZEBRA' } },
      };
      const res = await this.call('POST', `${GLS_SHIPMENTS_PATH}/reprintparcel`, 'pobranie etykiety', true, JSON.stringify(body));
      const parsed = safeJson<GlsReprint>(res.body);
      const data = (parsed?.CreatedShipment?.PrintData ?? parsed?.PrintData ?? [])[0]?.Data;
      if (typeof data !== 'string' || data.length === 0) throw fail(this.ctx(), 502, 'pobranie etykiety (pusta odpowiedz)');
      chunks.push(Buffer.from(data, 'base64'));
    }
    return { mime: pdf ? 'application/pdf' : 'application/x-zpl', bytes: Uint8Array.from(Buffer.concat(chunks)) };
  }

  async track(waybill: string): Promise<TrackingEvent[]> {
    if (!/^[A-Za-z0-9]{8}$/.test(waybill)) return [];
    let res: HttpResponse;
    try {
      res = await this.call('POST', `${GLS_TRACKING_PATH}/parceldetails`, 'sledzenie', true, JSON.stringify({ TrackID: waybill }), true);
    } catch (e) {
      if (e instanceof ConnectorApiError && e.actionable.code === 'NOT_FOUND') return [];
      throw e;
    }
    const out: TrackingEvent[] = [];
    for (const h of safeJson<GlsDetail>(res.body)?.UnitDetail?.History ?? []) {
      if (typeof h.StatusCode !== 'string' || typeof h.Date !== 'string' || Number.isNaN(Date.parse(h.Date))) continue;
      const e: TrackingEvent = { at: new Date(h.Date).toISOString(), status: mapGlsStatus(h.StatusCode), code: h.StatusCode };
      const d = sanitizeExternalText(h.Description);
      if (d !== undefined) e.description = d;
      const l = sanitizeExternalText(h.Location, 80);
      if (l !== undefined) e.location = l;
      out.push(e);
    }
    return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }

  requestPickup(req: PickupRequest): Promise<PickupReceipt> {
    return recordPickup(this.idem, req, 'gls');
  }

  async getStatus(pickupRef: string): Promise<CarrierStatus> {
    return pickupStatus(pickupRef, 'gls');
  }

  private ctx(): CallContext {
    return {
      transport: this.o.transport,
      service: 'GLS ShipIT',
      correlationId: this.o.correlationId ?? (() => `gls-${++this.seq}`),
      ...(this.o.retry ? { retry: this.o.retry } : {}),
      sleep: this.o.sleep,
    };
  }

  /** `unknownParcelIs404`: tracking zwraca 400 z naglowkiem error=INVALID_SHIPMENT_ID dla nieznanego numeru. */
  private async call(method: 'POST', path: string, what: string, retryable: boolean, body: string, unknownParcelIs404 = false): Promise<HttpResponse> {
    const user = (await this.o.secrets.get(GLS_SECRETS.user)).toString('utf8').trim();
    const pass = (await this.o.secrets.get(GLS_SECRETS.password)).toString('utf8').trim();
    return guardedCall(
      this.ctx(),
      {
        method,
        path,
        headers: {
          authorization: `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`,
          accept: GLS_ACCEPT,
          'content-type': GLS_CONTENT_TYPE,
        },
        body,
      },
      what,
      retryable,
      unknownParcelIs404 ? (res) => (res.status === 400 && lowerHeaders(res.headers).error === 'INVALID_SHIPMENT_ID' ? 404 : res.status) : undefined,
    );
  }
}

function safeJson<T>(s: string): T | undefined {
  try {
    return JSON.parse(s) as T;
  } catch {
    return undefined;
  }
}
