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
  pickupStatus,
  recordPickup,
  sanitizeExternalText,
  shortHash,
  validateShipment,
  type CallContext,
  type IdempotencyStore,
} from './common.js';

/** Wersje operacji webservice DPD Polska uzywane przez klienta (dryf wersji: test pilnuje nazw operacji). */
export const DPD_OPERATIONS = {
  generate: 'generatePackagesNumbersV9',
  labels: 'generateSpedLabelsV4',
  events: 'getEventsForWaybillV1',
} as const;
export const DPD_DOCS_URL = 'https://dpdservices.dpd.com.pl/DPDPackageObjServicesService/DPDPackageObjServices?wsdl';
export const DPD_SERVICES_BASE_URL = 'https://dpdservices.dpd.com.pl';
export const DPD_SERVICES_DEMO_URL = 'https://dpdservicesdemo.dpd.com.pl';
export const DPD_INFO_BASE_URL = 'https://dpdinfoservices.dpd.com.pl';
export const DPD_SERVICES_PATH = '/DPDPackageObjServicesService/DPDPackageObjServices';
export const DPD_INFO_PATH = '/DPDInfoServicesObjEventsService/DPDInfoServicesObjEvents';
const NS = 'http://dpdservices.dpd.com.pl/';
const NS_INFO = 'http://events.dpdinfoservices.dpd.com.pl/';

export const DPD_SECRETS = { login: 'dpd:login', password: 'dpd:password', masterFid: 'dpd:masterFid' } as const;

/** Strona przesylki w formacie DPD (dane osobowe zostaja w serwisie zrodlowym, tu tylko przechodza do payloadu). */
export interface DpdParty {
  name?: string;
  company?: string;
  address: string;
  city: string;
  postalCode: string;
  countryCode: string;
  phone?: string;
  email?: string;
  fid?: number;
}

export interface DpdPartyResolver {
  recipient(ref: string): Promise<DpdParty>;
  sender(ref: string): Promise<DpdParty>;
}

export interface DpdOptions {
  /** Transport do hosta DPDServices (dpdservices[demo].dpd.com.pl). */
  transport: HttpTransport;
  /** Transport do hosta DPDInfoServices (sledzenie); domyslnie ten sam co `transport`. */
  infoTransport?: HttpTransport;
  secrets: SecretStore;
  parties: DpdPartyResolver;
  mode?: ConnectorMode;
  gates?: ModeGates;
  labelFormat?: 'zpl' | 'pdf';
  idempotency?: IdempotencyStore;
  correlationId?: () => string;
  sleep?: (ms: number) => Promise<void>;
  retry?: { maxAttempts: number; baseMs: number };
  /** Sciezka uslugi sledzenia (instalacja demo uzywa innej niz produkcja). */
  infoPath?: string;
}

// --- minimalny XML (bez zaleznosci; odpowiedzi sa nieufne, wiec bez rozwijania encji zewnetrznych) ---

export function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function xmlUnescape(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}
const el = (name: string, v: string | number | undefined, inner?: string): string =>
  inner !== undefined ? `<${name}>${inner}</${name}>` : v === undefined || v === '' ? '' : `<${name}>${xmlEscape(String(v))}</${name}>`;

/** Wnetrza wszystkich elementow o danej nazwie lokalnej (z opcjonalnym prefiksem przestrzeni nazw). */
export function xmlAll(xml: string, name: string): string[] {
  const re = new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'g');
  return [...xml.matchAll(re)].map((m) => m[1] ?? '');
}
export function xmlFirst(xml: string, name: string): string | undefined {
  const v = xmlAll(xml, name)[0];
  return v === undefined ? undefined : xmlUnescape(v.trim());
}

function envelope(ns: string, op: string, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns1="${ns}"><soapenv:Body><ns1:${op}>${body}</ns1:${op}></soapenv:Body></soapenv:Envelope>`;
}

const party = (name: string, p: DpdParty): string =>
  el(
    name,
    undefined,
    el('address', p.address) +
      el('city', p.city) +
      el('company', p.company) +
      el('countryCode', p.countryCode) +
      el('email', p.email) +
      el('fid', p.fid) +
      el('name', p.name) +
      el('phone', p.phone) +
      el('postalCode', p.postalCode),
  );

/** Zdarzenia DPD (businessCode) na CarrierStatus. Lista kodow wymaga weryfikacji w sandboxie (patrz docs). */
const DPD_CODE_MAP: Record<string, CarrierStatus> = {
  '190101': 'requested',
  '190102': 'delivered',
};
export function mapDpdEvent(businessCode: string): CarrierStatus {
  return DPD_CODE_MAP[businessCode] ?? 'in_transit';
}

/** Czas zdarzenia DPD ("YYYY-MM-DD HH:mm:ss", czas polski) na ISO 8601 UTC. */
export function dpdTimeToIso(s: string): string | undefined {
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return undefined;
  const [y, mo, d, h, mi, se] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, se);
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Warsaw',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const offsetAt = (ms: number): number => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)) - ms;
  };
  let utc = asUtc - offsetAt(asUtc);
  utc = asUtc - offsetAt(utc);
  return Number.isNaN(utc) ? undefined : new Date(utc).toISOString();
}

/** Konektor `out`, domyslnie tryb draft: DPD Polska (webservice SOAP). Niezweryfikowany na zywo. */
export class DpdConnector implements Connector, CarrierPort {
  readonly name = 'carrier-dpd';
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  readonly drafts = new Map<string, unknown>();
  private seq = 0;
  private readonly idem: IdempotencyStore;

  constructor(private readonly o: DpdOptions) {
    this.mode = o.mode ?? 'draft';
    assertMode(this.direction, this.mode, o.gates);
    this.idem = o.idempotency ?? new InMemoryIdempotencyStore();
  }

  async createShipment(req: ShipmentRequest): Promise<ShipmentReceipt> {
    validateShipment(req);
    if (req.service !== undefined && req.service !== 'standard') throw new Error(`nieobslugiwana usluga DPD: ${req.service}`);
    const [sender, receiver] = await Promise.all([this.o.parties.sender(req.senderRef), this.o.parties.recipient(req.recipientRef)]);

    if (this.mode !== 'execute') {
      const ref = `draft-${shortHash(req.idempotencyKey)}`;
      const reused = this.drafts.has(ref);
      this.drafts.set(ref, { operation: DPD_OPERATIONS.generate, orderRef: req.orderRef, parcels: req.parcels.length });
      return { shipmentRef: ref, waybills: [], reused };
    }

    const known = await this.idem.get(req.idempotencyKey);
    if (known !== undefined) {
      const k = JSON.parse(known) as { ref: string; waybills: string[] };
      return { shipmentRef: k.ref, waybills: k.waybills, reused: true };
    }
    const parcels = req.parcels
      .map((p, i) =>
        el(
          'parcels',
          undefined,
          el('reference', `${req.orderRef}-${i + 1}`.slice(0, 100)) +
            el('sizeX', p.lengthMm !== undefined ? Math.ceil(p.lengthMm / 10) : undefined) +
            el('sizeY', p.widthMm !== undefined ? Math.ceil(p.widthMm / 10) : undefined) +
            el('sizeZ', p.heightMm !== undefined ? Math.ceil(p.heightMm / 10) : undefined) +
            el('weight', (p.weightGrams / 1000).toFixed(3)),
        ),
      )
      .join('');
    const body =
      el(
        'openUMLFeV11',
        undefined,
        el(
          'packages',
          undefined,
          parcels + el('payerType', 'SENDER') + party('receiver', receiver) + el('reference', req.orderRef.slice(0, 100)) + el('ref1', req.idempotencyKey.slice(0, 100)) + party('sender', sender),
        ),
      ) +
      el('pkgNumsGenerationPolicyV1', 'ALL_OR_NOTHING') +
      el('langCode', 'PL') +
      (await this.auth());
    const res = await this.soap('services', DPD_OPERATIONS.generate, body, 'tworzenie przesylki', false);
    const ret = xmlAll(res.body, 'return')[0] ?? '';
    const pkg = xmlAll(xmlAll(ret, 'Packages')[0] ?? '', 'Package')[0];
    if (pkg === undefined) throw fail(this.ctx(this.o.transport), 502, 'tworzenie przesylki: odpowiedz niezgodna ze schematem');
    const pkgHead = pkg.replace(/<(?:\w+:)?Parcels[\s\S]*$/, '');
    if (xmlFirst(pkgHead, 'Status') !== 'OK') throw fail(this.ctx(this.o.transport), 400, 'tworzenie przesylki odrzucone przez DPD');
    const packageId = xmlFirst(pkgHead, 'PackageId');
    const waybills = xmlAll(pkg, 'Parcel')
      .map((p) => xmlFirst(p, 'Waybill'))
      .filter((w): w is string => typeof w === 'string' && w.length > 0);
    if (packageId === undefined || !/^\d+$/.test(packageId) || waybills.length !== req.parcels.length) {
      throw fail(this.ctx(this.o.transport), 502, 'tworzenie przesylki: niezgodna liczba listow przewozowych');
    }
    await this.idem.set(req.idempotencyKey, JSON.stringify({ ref: packageId, waybills }));
    return { shipmentRef: packageId, waybills, reused: false };
  }

  async getLabel(shipmentRef: string): Promise<CarrierLabel> {
    if (!/^\d+$/.test(shipmentRef)) throw new Error('nieznana przesylka DPD (oczekiwano numeru pakietu)');
    const pdf = this.o.labelFormat === 'pdf';
    const body =
      el(
        'dpdServicesParamsV1',
        undefined,
        el('policy', 'STOP_ON_FIRST_ERROR') + el('session', undefined, el('packages', undefined, el('packageId', shipmentRef)) + el('sessionType', 'DOMESTIC')),
      ) +
      el('outputDocFormatV1', pdf ? 'PDF' : 'ZPL') +
      el('outputDocPageFormatV1', pdf ? 'A4' : 'LBL_PRINTER') +
      el('outputLabelType', 'BIC3') +
      (await this.auth());
    const res = await this.soap('services', DPD_OPERATIONS.labels, body, 'pobranie etykiety', true);
    const ret = xmlAll(res.body, 'return')[0] ?? '';
    const data = xmlFirst(ret, 'documentData');
    const st = xmlFirst(xmlAll(ret, 'statusInfo')[0] ?? '', 'status');
    if (st !== undefined && st !== 'OK') throw fail(this.ctx(this.o.transport), st === 'NOT_FOUND' ? 404 : 400, 'pobranie etykiety');
    if (data === undefined || data.length === 0) throw fail(this.ctx(this.o.transport), 502, 'pobranie etykiety (pusta odpowiedz)');
    return { mime: pdf ? 'application/pdf' : 'application/x-zpl', bytes: Uint8Array.from(Buffer.from(data, 'base64')) };
  }

  async track(waybill: string): Promise<TrackingEvent[]> {
    if (!/^[A-Za-z0-9]{6,40}$/.test(waybill)) return [];
    const { login, password } = await this.creds();
    const body =
      el('waybill', waybill) + el('eventsSelectType', 'ALL') + el('language', 'PL') + el('authDataV1', undefined, el('login', login) + el('password', password));
    const res = await this.soap('info', DPD_OPERATIONS.events, body, 'sledzenie', true);
    const out: TrackingEvent[] = [];
    for (const ev of xmlAll(res.body, 'eventsList')) {
      const at = dpdTimeToIso(xmlFirst(ev, 'eventTime') ?? '');
      const code = xmlFirst(ev, 'businessCode');
      if (at === undefined || code === undefined || code.length === 0) continue;
      const e: TrackingEvent = { at, status: mapDpdEvent(code), code: code.slice(0, 40) };
      const d = sanitizeExternalText(xmlFirst(ev, 'description'));
      if (d !== undefined) e.description = d;
      const loc = sanitizeExternalText(xmlFirst(ev, 'depotName'), 80);
      if (loc !== undefined) e.location = loc;
      out.push(e);
    }
    return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }

  requestPickup(req: PickupRequest): Promise<PickupReceipt> {
    return recordPickup(this.idem, req, 'dpd');
  }

  async getStatus(pickupRef: string): Promise<CarrierStatus> {
    return pickupStatus(pickupRef, 'dpd');
  }

  private async creds(): Promise<{ login: string; password: string; masterFid: string }> {
    const get = async (n: string): Promise<string> => (await this.o.secrets.get(n)).toString('utf8').trim();
    return { login: await get(DPD_SECRETS.login), password: await get(DPD_SECRETS.password), masterFid: await get(DPD_SECRETS.masterFid) };
  }

  private async auth(): Promise<string> {
    const c = await this.creds();
    return el('authDataV1', undefined, el('login', c.login) + el('masterFid', c.masterFid) + el('password', c.password));
  }

  private ctx(transport: HttpTransport): CallContext {
    return {
      transport,
      service: 'DPD',
      correlationId: this.o.correlationId ?? (() => `dpd-${++this.seq}`),
      ...(this.o.retry ? { retry: this.o.retry } : {}),
      sleep: this.o.sleep,
    };
  }

  private async soap(which: 'services' | 'info', op: string, body: string, what: string, retryable: boolean): Promise<HttpResponse> {
    const info = which === 'info';
    const transport = info ? (this.o.infoTransport ?? this.o.transport) : this.o.transport;
    const res = await guardedCall(
      this.ctx(transport),
      {
        method: 'POST',
        path: info ? (this.o.infoPath ?? DPD_INFO_PATH) : DPD_SERVICES_PATH,
        headers: { 'content-type': 'text/xml; charset=utf-8', soapaction: '""', accept: 'text/xml' },
        body: envelope(info ? NS_INFO : NS, op, body),
      },
      what,
      retryable,
      classifyFault,
    );
    // DPD bywa zwraca Fault z kodem 200: traktuj jako blad.
    if (/<(?:[\w-]+:)?Fault[\s>]/.test(res.body)) throw new ConnectorApiError(faultError(this.ctx(transport), res, what));
    return res;
  }
}

function faultText(res: HttpResponse): string {
  return xmlFirst(res.body, 'faultstring') ?? '';
}
/** SOAP Fault przychodzi z HTTP 500: bledy uwierzytelniania mapujemy na 401, reszta zostaje 5xx. */
function classifyFault(res: HttpResponse): number {
  if (res.status === 500 && /authenticat|login|password|unauthori[sz]ed|access denied|masterfid/i.test(faultText(res))) return 401;
  return res.status;
}
function faultError(c: CallContext, res: HttpResponse, what: string): ConnectorApiError['actionable'] {
  return fail(c, classifyFault({ ...res, status: 500 }), what).actionable;
}
