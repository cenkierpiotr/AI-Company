import {
  ConnectorApiError,
  FetchHttpTransport,
  mapHttpError,
  type Connector,
  type HttpTransport,
} from '@acos/connector-sdk';

/** Wersja uslugi BIR (przestrzen nazw WSDL). Dokumentacja: https://api.stat.gov.pl/Home/RegonApi */
export const API_VERSION = 'BIR1.2 (CIS/BIR/PUBL/2014/07)';
export const GUS_PROD_URL = 'https://wyszukiwarkaregon.stat.gov.pl';
export const GUS_TEST_URL = 'https://wyszukiwarkaregontest.stat.gov.pl';
const NS = 'http://CIS/BIR/PUBL/2014/07';
const NS_DATA = 'http://CIS/BIR/PUBL/2014/07/DataContract';

export interface GusResult {
  name: string;
  /** "active" gdy brak daty zakonczenia dzialalnosci; "inactive" w przeciwnym razie. */
  status: 'active' | 'inactive';
  regon: string | null;
}

export interface GusLookup {
  byNip(nip: string): Promise<GusResult | null>;
}

/** Dostarcza klucz API BIR (w produkcji z SecretStore, nigdy z kodu ani logow). */
export type GusKeyProvider = () => Promise<string>;

export interface GusOptions {
  transport: HttpTransport;
  apiKey: GusKeyProvider;
  /** Adres bazowy uslugi (do pola wsa:To); domyslnie produkcyjny. */
  baseUrl?: string;
  correlationId?: () => string;
}

const ENDPOINT = '/wsBIR/UslugaBIRzewnPubl.svc';

function xmlEscape(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Koperta SOAP 1.2 z naglowkami WS-Addressing wymaganymi przez BIR. */
export function soapEnvelope(action: string, bodyXml: string, toUrl: string): string {
  return (
    `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope" xmlns:ns="${NS}" xmlns:dat="${NS_DATA}">` +
    `<soap:Header xmlns:wsa="http://www.w3.org/2005/08/addressing">` +
    `<wsa:To>${toUrl}</wsa:To><wsa:Action>${NS}/IUslugaBIRzewnPubl/${action}</wsa:Action></soap:Header>` +
    `<soap:Body>${bodyXml}</soap:Body></soap:Envelope>`
  );
}

function tag(xml: string, name: string): string | null {
  const m = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml);
  return m ? decode(m[1]!.trim()) : null;
}

function decode(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Konektor `in`, tryb `read`: BIR1 (GUS), logowanie kluczem i wyszukanie po NIP. Sesja (sid) tylko w pamieci. */
export class GusConnector implements Connector, GusLookup {
  readonly name = 'gus';
  readonly direction = 'in' as const;
  readonly mode = 'read' as const;
  private sid: string | null = null;
  private seq = 0;
  constructor(private readonly o: GusOptions) {}

  private cid(): string {
    return this.o.correlationId?.() ?? `gus-${++this.seq}`;
  }

  private async call(action: string, body: string, sid?: string): Promise<string> {
    const res = await this.o.transport.request({
      method: 'POST',
      path: ENDPOINT,
      headers: {
        'content-type': `application/soap+xml; charset=utf-8; action="${NS}/IUslugaBIRzewnPubl/${action}"`,
        ...(sid ? { sid } : {}),
      },
      body: soapEnvelope(action, body, `${this.o.baseUrl ?? GUS_PROD_URL}${ENDPOINT}`),
    });
    if (res.status < 200 || res.status >= 300) {
      throw new ConnectorApiError(mapHttpError('GUS BIR', res.status, res.headers, this.cid(), action));
    }
    return res.body;
  }

  private async login(): Promise<string> {
    const key = await this.o.apiKey();
    const xml = await this.call('Zaloguj', `<ns:Zaloguj><ns:pKluczUzytkownika>${xmlEscape(key)}</ns:pKluczUzytkownika></ns:Zaloguj>`);
    const sid = tag(xml, 'ZalogujResult');
    if (!sid) {
      throw new ConnectorApiError(mapHttpError('GUS BIR', 401, {}, this.cid(), 'Zaloguj: brak sesji (zly klucz API)'));
    }
    this.sid = sid;
    return sid;
  }

  async byNip(nip: string, retried = false): Promise<GusResult | null> {
    if (!/^\d{10}$/.test(nip)) throw new Error('niepoprawny NIP');
    const sid = this.sid ?? (await this.login());
    const xml = await this.call(
      'DaneSzukajPodmioty',
      `<ns:DaneSzukajPodmioty><ns:pParametryWyszukiwania><dat:Nip>${nip}</dat:Nip></ns:pParametryWyszukiwania></ns:DaneSzukajPodmioty>`,
      sid,
    );
    const result = /<DaneSzukajPodmiotyResult\b[^>]*\/>/.test(xml) ? '' : tag(xml, 'DaneSzukajPodmiotyResult');
    if (result === null) {
      // sesja wygasla: jedno ponowne logowanie
      if (!retried && (/sesj/i.test(xml) || /session/i.test(xml))) {
        this.sid = null;
        await this.login();
        return this.byNip(nip, true);
      }
      throw new ConnectorApiError(mapHttpError('GUS BIR', 502, {}, this.cid(), 'odpowiedz niezgodna ze schematem'));
    }
    if (result === '') return null;
    const name = tag(result, 'Nazwa');
    if (!name) throw new ConnectorApiError(mapHttpError('GUS BIR', 502, {}, this.cid(), 'brak nazwy w odpowiedzi'));
    const end = tag(result, 'DataZakonczeniaDzialalnosci');
    return { name, status: end ? 'inactive' : 'active', regon: tag(result, 'Regon') };
  }
}

/**
 * Fabryka z konfiguracji srodowiska. Klucz API z ACOS_GUS_API_KEY (docelowo SecretStore).
 * ACOS_GUS_ENV=test przelacza na srodowisko testowe GUS (klucz testowy z dokumentacji BIR).
 */
export function createGusConnector(
  env: Record<string, string | undefined>,
  opts: { fetchImpl?: typeof fetch } = {},
): GusConnector {
  const baseUrl = env.ACOS_GUS_ENV === 'test' ? GUS_TEST_URL : GUS_PROD_URL;
  const key = env.ACOS_GUS_API_KEY;
  return new GusConnector({
    transport: new FetchHttpTransport(baseUrl, { timeoutMs: 20_000, ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}) }),
    apiKey: async () => {
      if (!key) throw new Error('brak ACOS_GUS_API_KEY');
      return key;
    },
    baseUrl,
  });
}

export { connectorManifest } from './manifest.js';
