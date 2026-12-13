import { randomUUID } from 'node:crypto';
import {
  ConnectorApiError,
  OAuth2Client,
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
 * Wersja API UPS (pinowana; test pilnuje sciezki /api/shipments/v1/ i /api/track/v1/).
 * Dokumentacja: UPS_DOCS_URL. Kszalt z portalu deweloperskiego UPS, odczyt 2026-12-12.
 */
export const UPS_API_VERSION = '1';
export const UPS_DOCS_URL = 'https://developer.ups.com/api-catalog';
/** Endpoint tokenu OAuth2 UPS (client_credentials); token w SecretStore, nie w kodzie. */
export const UPS_TOKEN_URL = 'https://token-identity.ups.com/api/oauth/1.0/authorize';
export const UPS_TOKEN_SECRET = 'ups:oauth2:token';
export const UPS_CLIENT_SECRET_NAME = 'ups:oauth2:client_secret';

/** Kody statusu sledzenia UPS (statusCode) na CarrierStatus; nieznane to in_transit. */
const UPS_STATUS_MAP: Record<string, TrackingEvent['status']> = {
  DLM: 'delivered',
  'in-transit': 'in_transit',
  IT: 'in_transit',
  'out-for-delivery': 'in_transit',
  OFD: 'in_transit',
  'pre-transit': 'requested',
  'pending-acceptance': 'requested',
  'accepted': 'requested',
  'undeliverable': 'unknown',
  'failed': 'unknown',
};
export function mapUpsStatus(status: string | undefined): TrackingEvent['status'] {
  return status ? UPS_STATUS_MAP[status] ?? 'in_transit' : 'unknown';
}

interface UpsShipmentResponse {
  shipment: { trackingNumber?: string; shipmentId?: string } | null;
}
interface UpsTrackDetail {
  activity?: { date?: string; location?: { city?: string; postalCode?: string } };
  status?: string;
  statusCode?: string;
  description?: string;
}
interface UpsTrackResponse {
  details?: UpsTrackDetail[];
}

export interface UpsOptions {
  /** Transport do hosta UPS API. W testach atrapa; produkcyjnie FetchHttpTransport. */
  transport: HttpTransport;
  secrets: SecretStore;
  /** Rozwiazuje opaque referencje adresow (dane osobowe zostaja w serwisie zrodlowym). */
  resolveAddress: AddressResolver;
  /** Nazwa konta klienta UPS (client_id); z konfiguracji. */
  clientId: string;
  /** Numer konta UPS (account number); z konfiguracji. */
  accountNumber: string;
  mode?: ConnectorMode;
  gates?: ModeGates;
  /** Format etykiety: ZPL (tekst) albo PDF. Domyślnie ZPL. */
  labelFormat?: 'ZPL' | 'PDF';
  sleep?: (ms: number) => Promise<void>;
  /**
   * Dostawca tokenu OAuth2. Domyślnie z OAuth2Client (client_credentials + SecretStore);
   * wstrzykiwany w testach (brak realnej sieci).
   */
  tokenProvider?: () => Promise<string>;
}

/** Buduje dostawce tokenu OAuth2 client_credentials z SecretStore (dla UPS). */
export function upsOAuth2TokenProvider(secrets: SecretStore, clientId: string, transport?: HttpTransport) {
  const client = new OAuth2Client({
    tokenUrl: UPS_TOKEN_URL,
    clientId,
    secrets,
    grant: 'client_credentials',
    clientSecretName: UPS_CLIENT_SECRET_NAME,
    ...(transport ? { transport } : {}),
  });
  return async (): Promise<string> => client.getAccessToken();
}

/**
 * Konektor `out`, domyslnie tryb draft: UPS REST (Shipments/Track v1, OAuth2 client_credentials).
 * Etykieta pobierana z osobnego endpointu UPS (override getLabels). Niezweryfikowany na zywo.
 */
export class UpsConnector extends HttpCarrierBase {
  readonly name = 'carrier-ups';
  private readonly o: UpsOptions;
  private readonly tokenProvider: () => Promise<string>;
  private seq = 0;

  constructor(o: UpsOptions) {
    const client: CarrierClientOptions = {
      mode: o.mode,
      gates: o.gates,
      resolveAddress: o.resolveAddress,
      ...(o.sleep ? { sleep: o.sleep } : {}),
    };
    super(o.transport, client);
    this.o = o;
    this.tokenProvider = o.tokenProvider ?? upsOAuth2TokenProvider(o.secrets, o.clientId, o.transport);
  }

  protected async create(req: ShipmentRequest, validateOnly: boolean): Promise<CreatedShipment | null> {
    if (req.service !== undefined && req.service !== 'standard') {
      throw new Error(`nieobslugiwana usluga UPS: ${req.service}`);
    }
    // Draft: walidacja lokalna, bez ruchu sieciowego (zapisy sa poza trybem draft).
    if (validateOnly) return null;
    const [sender, recipient] = await Promise.all([
      this.o.resolveAddress(req.senderRef),
      this.o.resolveAddress(req.recipientRef),
    ]);
    const payload = {
      shipFrom: { address: addr(sender), accountNumber: this.o.accountNumber },
      shipTo: { address: addr(recipient) },
      packages: req.parcels.map((p) => ({
        packageType: 'PACK',
        weight: { weight: (p.weightGrams / 1000).toFixed(3), unitOfMeasurement: 'KGM' },
      })),
      shipment: { reference: req.idempotencyKey.slice(0, 30) },
    };
    const res = await this.call(
      {
        method: 'POST',
        path: `/api/shipments/v${UPS_API_VERSION}/shipments`,
        headers: await this.headers(),
        body: JSON.stringify(payload),
      },
      'tworzenie przesylki',
      'UPS',
      false,
    );
    const parsed = this.parse(res.body, 'tworzenie przesylki');
    const trackingNumber = parsed.shipment?.trackingNumber;
    if (typeof trackingNumber !== 'string' || trackingNumber.length === 0) {
      throw new ConnectorApiError(mapHttpError('UPS', 502, res.headers, this.cid(), 'tworzenie przesylki: brak trackingNumber'));
    }
    // UPS nadaje jeden trackingNumber na przesylke; kontrakt wymaga listu na paczke (per-parcel).
    const waybills = perParcelWaybills(trackingNumber, req.parcels.length);
    // Etykieta pobierana na zapytanie (override getLabels), wiec w create pusta; base to ignoruje.
    return { shipmentRef: trackingNumber, waybills, labels: [] };
  }

  protected async fetchTracking(waybill: string): Promise<TrackingEvent[]> {
    if (!/^[A-Za-z0-9]{6,40}$/.test(waybill)) return [];
    let res: HttpResponse;
    try {
      res = await this.call(
        {
          method: 'POST',
          path: `/api/track/v${UPS_API_VERSION}/details/${encodeURIComponent(waybill)}`,
          headers: await this.headers(),
        },
        'sledzenie',
        'UPS',
        true,
      );
    } catch (e) {
      if (e instanceof ConnectorApiError && e.actionable.code === 'NOT_FOUND') return [];
      throw e;
    }
    let data: UpsTrackResponse;
    try {
      data = JSON.parse(res.body) as UpsTrackResponse;
    } catch {
      return [];
    }
    const out: TrackingEvent[] = [];
    for (const d of data.details ?? []) {
      if (typeof d.activity?.date !== 'string' || Number.isNaN(Date.parse(d.activity.date))) continue;
      const e: TrackingEvent = {
        at: new Date(d.activity.date).toISOString(),
        status: mapUpsStatus(d.statusCode),
        code: d.statusCode ?? d.status ?? 'unknown',
      };
      const desc = sanitizeExternalText(d.description);
      if (desc !== undefined) e.description = desc;
      const loc = sanitizeExternalText(d.activity.location?.city, 80);
      if (loc !== undefined) e.location = loc;
      out.push(e);
    }
    return out;
  }

  /** UPS daje etykiete z osobnego endpointu; override cache'u base (pobranie na zapytanie). */
  override async getLabels(shipmentRef: string): Promise<import('@acos/connector-carrier').CarrierLabel[]> {
    if (!/^[A-Za-z0-9]{6,40}$/.test(shipmentRef)) throw new Error('nieznana przesylka UPS');
    const fmt = this.o.labelFormat === 'PDF' ? 'PDF' : 'ZPL';
    const res = await this.call(
      {
        method: 'POST',
        path: `/api/shipments/v${UPS_API_VERSION}/shipments/${encodeURIComponent(shipmentRef)}/label`,
        headers: await this.headers(),
        body: JSON.stringify({ format: fmt }),
      },
      'pobranie etykiety',
      'UPS',
      true,
    );
    const content = this.parseLabel(res.body);
    return [labelFromResponse(content, fmt, shipmentRef)];
  }

  private parseLabel(body: string): string {
    let parsed: { content?: string };
    try {
      parsed = JSON.parse(body) as { content?: string };
    } catch {
      return '';
    }
    return typeof parsed.content === 'string' ? parsed.content : '';
  }

  private parse(body: string, what: string): UpsShipmentResponse {
    try {
      return JSON.parse(body) as UpsShipmentResponse;
    } catch {
      throw new ConnectorApiError(mapHttpError('UPS', 502, {}, this.cid(), `${what}: odpowiedz nie jest JSON`));
    }
  }

  private cid(): string {
    return `ups-${++this.seq}-${randomUUID()}`;
  }

  private async headers(): Promise<Record<string, string>> {
    const token = await this.tokenProvider();
    return { authorization: `Bearer ${token}`, accept: 'application/json', 'content-type': 'application/json' };
  }
}

function addr(a: {
  name: string;
  company?: string;
  street?: string;
  houseNumber?: string;
  postalCode: string;
  city: string;
  countryCode: string;
}): Record<string, string> {
  return {
    name: a.company ?? a.name,
    ...(a.street ? { addressLine1: a.street } : {}),
    ...(a.houseNumber ? { addressLine2: a.houseNumber } : {}),
    postalCode: a.postalCode,
    city: a.city,
    country: a.countryCode,
  };
}
