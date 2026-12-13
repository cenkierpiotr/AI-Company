import { z } from 'zod';
import { ConnectorApiError, FetchHttpTransport, mapHttpError, type Connector, type HttpTransport } from '@acos/connector-sdk';

/** Wynik wyszukania podmiotu na Bialej Liscie VAT (MF, wl-api.mf.gov.pl). */
export interface WhitelistSubject {
  nip: string;
  name: string;
  /** statusVat z API: Czynny, Zwolniony, Niezarejestrowany. */
  statusVat: string;
  accountNumbers: string[];
}

export interface WhitelistLookup {
  /** Czy rachunek jest na bialej liscie dla NIP na dzien (YYYY-MM-DD). */
  checkAccount(nip: string, account: string, date: string): Promise<boolean>;
  search(nip: string, date: string): Promise<WhitelistSubject | null>;
}

const NIP = /^\d{10}$/;
const ACCOUNT = /^\d{26}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const CheckResp = z.object({ result: z.object({ accountAssigned: z.enum(['TAK', 'NIE']) }) });
const SearchResp = z.object({
  result: z.object({
    subject: z
      .object({
        name: z.string(),
        nip: z.string(),
        statusVat: z.string(),
        accountNumbers: z.array(z.string()),
      })
      .nullable(),
  }),
});

export interface WhitelistOptions {
  transport: HttpTransport;
  correlationId?: () => string;
}

/** Konektor `in`, tryb `read`: wylacznie zapytania GET do publicznego API MF. */
export class WhitelistConnector implements Connector, WhitelistLookup {
  readonly name = 'whitelist';
  readonly direction = 'in' as const;
  readonly mode = 'read' as const;
  private seq = 0;
  constructor(private readonly o: WhitelistOptions) {}

  private cid(): string {
    return this.o.correlationId?.() ?? `wl-${++this.seq}`;
  }

  private async get<T>(path: string, schema: z.ZodType<T>, what: string): Promise<T> {
    const res = await this.o.transport.request({ method: 'GET', path, headers: { accept: 'application/json' } });
    if (res.status < 200 || res.status >= 300) {
      throw new ConnectorApiError(mapHttpError('Biala Lista VAT', res.status, res.headers, this.cid(), what));
    }
    let json: unknown;
    try {
      json = JSON.parse(res.body);
    } catch {
      json = null;
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new ConnectorApiError(
        mapHttpError('Biala Lista VAT', 502, {}, this.cid(), `${what}: odpowiedz niezgodna ze schematem`),
      );
    }
    return parsed.data;
  }

  async checkAccount(nip: string, account: string, date: string): Promise<boolean> {
    if (!NIP.test(nip) || !DATE.test(date)) throw new Error('niepoprawny NIP lub data');
    const acc = account.replace(/\s/g, '').replace(/^PL/i, '');
    if (!ACCOUNT.test(acc)) throw new Error('niepoprawny numer rachunku (NRB, 26 cyfr)');
    const r = await this.get(`/api/check/nip/${nip}/bank-account/${acc}?date=${date}`, CheckResp, 'check');
    return r.result.accountAssigned === 'TAK';
  }

  async search(nip: string, date: string): Promise<WhitelistSubject | null> {
    if (!NIP.test(nip) || !DATE.test(date)) throw new Error('niepoprawny NIP lub data');
    const r = await this.get(`/api/search/nip/${nip}?date=${date}`, SearchResp, 'search');
    return r.result.subject;
  }
}

export { connectorManifest } from './manifest.js';

export const WHITELIST_BASE_URL = 'https://wl-api.mf.gov.pl';

/** Fabryka: realny transport (FetchHttpTransport, timeout 20 s, redirect tylko w obrebie hosta). */
export function createWhitelistConnector(opts: { fetchImpl?: typeof fetch } = {}): WhitelistConnector {
  return new WhitelistConnector({
    transport: new FetchHttpTransport(WHITELIST_BASE_URL, {
      timeoutMs: 20_000,
      ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    }),
  });
}
