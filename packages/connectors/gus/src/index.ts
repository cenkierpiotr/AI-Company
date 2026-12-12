import { ConnectorApiError, mapHttpError, type Connector, type HttpTransport } from '@acos/connector-sdk';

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
  correlationId?: () => string;
}

const ENDPOINT = '/wsBIR/UslugaBIRzewnPubl.svc';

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
      headers: { 'content-type': 'application/soap+xml', soapaction: action, ...(sid ? { sid } : {}) },
      body,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new ConnectorApiError(mapHttpError('GUS BIR', res.status, res.headers, this.cid(), action));
    }
    return res.body;
  }

  private async login(): Promise<string> {
    const key = await this.o.apiKey();
    const xml = await this.call('Zaloguj', `<Zaloguj><pKluczUzytkownika>${key}</pKluczUzytkownika></Zaloguj>`);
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
      `<DaneSzukajPodmioty><pParametryWyszukiwania><Nip>${nip}</Nip></pParametryWyszukiwania></DaneSzukajPodmioty>`,
      sid,
    );
    const result = tag(xml, 'DaneSzukajPodmiotyResult');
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
