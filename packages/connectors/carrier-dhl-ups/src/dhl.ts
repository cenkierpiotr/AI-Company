import { randomUUID } from 'node:crypto';
import {
  ConnectorApiError,
  mapHttpError,
  type ConnectorMode,
  type HttpTransport,
  type HttpResponse,
  type ModeGates,
  type SecretStore,
} from '@acos/connector-sdk';
import type { ShipmentRequest, TrackingEvent } from '@acos/connector-carrier';
import {
  labelFromResponse,
  perParcelWaybills,
  sanitizeExternalText,
  type AddressResolver,
  type CarrierClientOptions,
  type CreatedShipment,
  HttpCarrierBase,
} from './base.js';

/**
 * Wersja API DHL Parcel PL (pinowana; test pilnuje sciezki /api/v1/...).
 * Dokumentacja: DHL_DOCS_URL. Kszalt z portalu deweloperskiego DHL, odczyt 2026-12-12.
 */
export const DHL_API_VERSION = '1';
export const DHL_DOCS_URL = 'https://commerce.developer.dhl.com/usd19/docs/parcel-de/getting-started';
export const DHL_TOKEN_SECRET = 'dhl:parcel:token';
export const DHL_ACCOUNT_SECRET = 'dhl:parcel:account';
/** Produkty DHL Parcel PL obslugiwane przez konektor; reszta odrzucana (fail closed). */
export const DHL_PRODUCTS = ['DOMESTIC', 'DOMESTIC_09', 'DOMESTIC_12', 'INTERNATIONAL', 'PALLET'] as const;

/** Kody statusu sledzenia DHL Parcel na CarrierStatus; nieznane to in_transit. */
const DHL_STATUS_MAP: Record<string, TrackingEvent['status']> = {
  created: 'requested',
  'information-received': 'requested',
  'pickup-arranged': 'requested',
  'in-transit': 'in_transit',
  'out-for-delivery': 'in_transit',
  'available-for-pickup': 'in_transit',
  delivered: 'delivered',
  'picked-up': 'delivered',
  'further-details-required': 'unknown',
  'delivery-unsuccessful': 'unknown',
  'unknown-at-this-time': 'unknown',
  'pickup-missed': 'unknown',
};
export function mapDhlStatus(status: string | undefined): TrackingEvent['status'] {
  return status ? DHL_STATUS_MAP[status] ?? 'in_transit' : 'unknown';
}

interface DhlShipmentResponse {
  shipments?: Array<{
    shipmentId?: string;
    waybillNumber?: string;
    label?: { labelData?: Array<{ content?: string; format?: string }> };
  }>;
}
interface DhlTrackEvent {
  statusCode?: string;
  description?: string;
  timestamp?: string;
  location?: { address?: { addressLocality?: string } };
}
interface DhlTrackResponse {
  shipments?: Array<{ events?: DhlTrackEvent[] }>;
}

export interface DhlOptions {
  /** Transport do hosta DHL Parcel API. W testach atrapa; produkcyjnie FetchHttpTransport. */
  transport: HttpTransport;
  secrets: SecretStore;
  /** Rozwiazuje opaque referencje adresow (dane osobowe zostaja w serwisie zrodlowym). */
  resolveAddress: AddressResolver;
  /** Numer konta DHL (billing); z konfiguracji, nie z kodu. */
  accountNumber: string;
  /** Produkt, gdy `ShipmentRequest.service` puste. */
  defaultProduct?: string;
  mode?: ConnectorMode;
  gates?: ModeGates;
  /** ZPL (tekst) domyslnie; PDF wymaga transportu binarnego. */
  labelFormat?: 'ZPL' | 'PDF';
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Konektor `out`, domyslnie tryb draft: DHL Parcel Poland (REST, Bearer token).
 * Draft: walidacja lokalna bez ruchu sieciowego (zadanie odrzucone, brak skutku);
 * execute: tworzy przesylke i zapisuje etykiete z odpowiedzi (DHL nadaje etykiete
 * przy tworzeniu). Niezweryfikowany na zywo.
 */
export class DhlConnector extends HttpCarrierBase {
  readonly name = 'carrier-dhl';
  private readonly o: DhlOptions;
  private seq = 0;

  constructor(o: DhlOptions) {
    const client: CarrierClientOptions = {
      mode: o.mode,
      gates: o.gates,
      resolveAddress: o.resolveAddress,
      ...(o.sleep ? { sleep: o.sleep } : {}),
    };
    super(o.transport, client);
    this.o = o;
  }

  protected async create(req: ShipmentRequest, validateOnly: boolean): Promise<CreatedShipment | null> {
    const product = req.service ?? this.o.defaultProduct ?? 'DOMESTIC';
    if (!(DHL_PRODUCTS as readonly string[]).includes(product)) {
      throw new Error(`nieobslugiwany produkt DHL: ${product}`);
    }
    // Draft: walidacja lokalna, bez ruchu sieciowego (zapisy sa poza trybem draft).
    if (validateOnly) return null;
    const [sender, recipient] = await Promise.all([
      this.o.resolveAddress(req.senderRef),
      this.o.resolveAddress(req.recipientRef),
    ]);
    const shipment = {
      accounts: [{ number: this.o.accountNumber, type: 'shipper' }],
      product,
      customerReferences: [req.idempotencyKey.slice(0, 30)],
      shipper: party(sender),
      receiver: party(recipient),
      pieces: req.parcels.map((p, i) => ({
        type: 'PACKAGE',
        weight: (p.weightGrams / 1000).toFixed(3),
        index: i + 1,
        clientPieceId: `${req.orderRef}-${i + 1}`.slice(0, 100),
        ...(p.lengthMm !== undefined ? { length: p.lengthMm / 10 } : {}),
        ...(p.widthMm !== undefined ? { width: p.widthMm / 10 } : {}),
        ...(p.heightMm !== undefined ? { height: p.heightMm / 10 } : {}),
      })),
      labelFormat: this.o.labelFormat === 'PDF' ? 'PDF' : 'ZPL',
      skipPackagelessLabel: false,
      shipmentId: req.idempotencyKey.slice(0, 30),
    };
    const res = await this.call(
      {
        method: 'POST',
        path: `/api/v${DHL_API_VERSION}/shipments`,
        headers: await this.headers(true),
        body: JSON.stringify({ shipments: [shipment] }),
      },
      'tworzenie przesylki',
      'DHL',
      false,
    );
    const parsed = this.parseCreate(res.body, res.headers);
    const waybills = perParcelWaybills(parsed.shipmentRef, req.parcels.length);
    const base = parsed.label;
    const labels = waybills.map(() => ({ mime: base.mime, bytes: base.bytes }));
    return { shipmentRef: parsed.shipmentRef, waybills, labels };
  }

  protected async fetchTracking(waybill: string): Promise<TrackingEvent[]> {
    if (!/^[A-Za-z0-9]{6,40}$/.test(waybill)) return [];
    let res: HttpResponse;
    try {
      res = await this.call(
        {
          method: 'GET',
          path: `/api/v${DHL_API_VERSION}/track/shipments?trackingNumber=${encodeURIComponent(waybill)}`,
          headers: await this.headers(false),
        },
        'sledzenie',
        'DHL',
        true,
      );
    } catch (e) {
      if (e instanceof ConnectorApiError && e.actionable.code === 'NOT_FOUND') return [];
      throw e;
    }
    return this.parseTrack(res.body);
  }

  private parseCreate(body: string, headers: Record<string, string>): { shipmentRef: string; label: { mime: string; bytes: Uint8Array } } {
    let parsed: DhlShipmentResponse;
    try {
      parsed = JSON.parse(body) as DhlShipmentResponse;
    } catch {
      throw new ConnectorApiError(mapHttpError('DHL', 502, headers, this.cid(), 'tworzenie przesylki: odpowiedz nie jest JSON'));
    }
    const s = parsed.shipments?.[0];
    if (s === undefined || typeof s.shipmentId !== 'string' || s.shipmentId.length === 0) {
      throw new ConnectorApiError(mapHttpError('DHL', 502, headers, this.cid(), 'tworzenie przesylki: brak shipmentId'));
    }
    const labelData = s.label?.labelData?.[0];
    if (labelData === undefined || labelData.content === undefined || labelData.content.length === 0) {
      throw new ConnectorApiError(mapHttpError('DHL', 502, headers, this.cid(), 'tworzenie przesylki: brak etykiety'));
    }
    const label = labelFromResponse(labelData.content, labelData.format, s.shipmentId);
    return { shipmentRef: s.shipmentId, label };
  }

  private parseTrack(body: string): TrackingEvent[] {
    let data: DhlTrackResponse;
    try {
      data = JSON.parse(body) as DhlTrackResponse;
    } catch {
      return [];
    }
    const out: TrackingEvent[] = [];
    for (const ev of data.shipments?.[0]?.events ?? []) {
      if (typeof ev.timestamp !== 'string' || Number.isNaN(Date.parse(ev.timestamp))) continue;
      const e: TrackingEvent = {
        at: new Date(ev.timestamp).toISOString(),
        status: mapDhlStatus(ev.statusCode),
        code: ev.statusCode ?? 'unknown',
      };
      const desc = sanitizeExternalText(ev.description);
      if (desc !== undefined) e.description = desc;
      const loc = sanitizeExternalText(ev.location?.address?.addressLocality, 80);
      if (loc !== undefined) e.location = loc;
      out.push(e);
    }
    return out;
  }

  private cid(): string {
    return `dhl-${++this.seq}-${randomUUID()}`;
  }

  private async headers(json: boolean): Promise<Record<string, string>> {
    const token = (await this.o.secrets.get(DHL_TOKEN_SECRET)).toString('utf8').trim();
    const h: Record<string, string> = { authorization: `Bearer ${token}`, accept: 'application/json' };
    if (json) h['content-type'] = 'application/json';
    return h;
  }
}

function party(a: {
  name: string;
  company?: string;
  street?: string;
  postalCode: string;
  city: string;
  countryCode: string;
}): Record<string, string> {
  return {
    name: a.company ?? a.name,
    postalCode: a.postalCode,
    city: a.city,
    country: a.countryCode,
    ...(a.street ? { addressStreet: a.street } : {}),
  };
}
