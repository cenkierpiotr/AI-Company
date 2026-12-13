import { createHash } from 'node:crypto';
import {
  ConnectorApiError,
  assertMode,
  defaultMode,
  mapHttpError,
  type Connector,
  type ConnectorMode,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type ModeGates,
} from '@acos/connector-sdk';

/**
 * Wzorcowe adaptery SaaS (Output Engine, W9): konektory `out` na SDK. Domyslnie tryb draft: zadanie jest
 * budowane i zapisywane jako szkic, NIC nie wychodzi. Tryb execute wymaga bramki (ModeGates.executeAllowed).
 * Host i uwierzytelnienie zapewnia transport (HttpTransport); adapter zna tylko sciezki. Brak realnych wywolan w testach.
 */

export interface SaasDraft {
  adapter: string;
  idempotencyKey: string;
  request: Pick<HttpRequest, 'method' | 'path' | 'body'>;
}

export interface SaasReceipt {
  status: 'drafted' | 'sent';
  idempotencyKey: string;
  /** Status HTTP odpowiedzi (tylko gdy sent). */
  httpStatus?: number;
}

export interface SaasPort<TIn> {
  send(input: TIn): Promise<SaasReceipt>;
}

export interface SaasAdapterOptions {
  transport: HttpTransport;
  /** Domyslnie draft. */
  mode?: ConnectorMode;
  gates?: ModeGates;
  /** Token/klucz API z SecretStore (nigdy z kodu); wysylany jako Authorization: Bearer. */
  token?: () => Promise<string>;
  correlationId?: () => string;
}

export class SaasValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SaasValidationError';
  }
}

abstract class SaasOutAdapter<TIn> implements Connector, SaasPort<TIn> {
  abstract readonly name: string;
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  /** Szkice zlozone w trybie draft (do podgladu i zatwierdzenia czlowieka). */
  readonly drafts: SaasDraft[] = [];
  private seq = 0;

  protected constructor(protected readonly o: SaasAdapterOptions) {
    this.mode = o.mode ?? defaultMode('out');
    assertMode(this.direction, this.mode, o.gates);
  }

  /** Waliduje wejscie i buduje zadanie HTTP (bez sieci). */
  protected abstract build(input: TIn): Pick<HttpRequest, 'method' | 'path' | 'body'>;

  async send(input: TIn): Promise<SaasReceipt> {
    const req = this.build(input);
    const idempotencyKey = createHash('sha256').update(`${this.name}|${req.method}|${req.path}|${req.body ?? ''}`).digest('hex');
    if (this.mode === 'draft') {
      if (!this.drafts.some((d) => d.idempotencyKey === idempotencyKey)) this.drafts.push({ adapter: this.name, idempotencyKey, request: req });
      return { status: 'drafted', idempotencyKey };
    }
    assertMode(this.direction, this.mode, this.o.gates);
    const headers: Record<string, string> = { 'content-type': 'application/json', 'idempotency-key': idempotencyKey };
    if (this.o.token) headers['authorization'] = `Bearer ${await this.o.token()}`;
    const res: HttpResponse = await this.o.transport.request({ ...req, headers });
    if (res.status < 200 || res.status >= 300) {
      throw new ConnectorApiError(mapHttpError(this.name, res.status, res.headers, this.o.correlationId?.() ?? `${this.name}-${++this.seq}`, 'wysylka'));
    }
    return { status: 'sent', idempotencyKey, httpStatus: res.status };
  }
}

// ---------- Powiadomienia czatowe (styl Slack/Teams incoming webhook) ----------

export interface ChatNotifyInput {
  text: string;
  /** Opcjonalny kanal (Slack); Teams ignoruje. */
  channel?: string;
}
export interface ChatNotifyOptions extends SaasAdapterOptions {
  flavor: 'slack' | 'teams';
  /** Sciezka incoming webhooka u dostawcy (zawiera sekret URL; trzymac w SecretStore). */
  webhookPath: string;
}

const MASS_MENTION = /<!(channel|here|everyone)>|(^|\s)@(channel|here|everyone)\b/i;

export class ChatNotifyAdapter extends SaasOutAdapter<ChatNotifyInput> {
  readonly name = 'saas-chat-notify';
  constructor(private readonly opt: ChatNotifyOptions) {
    super(opt);
    if (!opt.webhookPath.startsWith('/')) throw new SaasValidationError('webhookPath musi zaczynac sie od "/".');
  }
  protected build(i: ChatNotifyInput): Pick<HttpRequest, 'method' | 'path' | 'body'> {
    const text = i.text.trim();
    if (text.length < 1 || text.length > 4000) throw new SaasValidationError('Tekst: 1-4000 znakow.');
    if (MASS_MENTION.test(text)) throw new SaasValidationError('Wzmianki masowe (@channel/@here/@everyone) sa zablokowane.');
    if (i.channel !== undefined && !/^[#@]?[\w.-]{1,80}$/.test(i.channel)) throw new SaasValidationError('Niepoprawna nazwa kanalu.');
    const body =
      this.opt.flavor === 'slack'
        ? { text, ...(i.channel ? { channel: i.channel } : {}) }
        : { '@type': 'MessageCard', '@context': 'https://schema.org/extensions', text };
    return { method: 'POST', path: this.opt.webhookPath, body: JSON.stringify(body) };
  }
}

// ---------- Generic REST ----------

export interface RestInput {
  method: 'POST' | 'PUT';
  path: string;
  body: Record<string, unknown>;
}
export interface RestOptions extends SaasAdapterOptions {
  /** Dozwolone prefiksy sciezek (np. ["/api/v1/tickets"]); pusta lista = nic nie przejdzie. */
  allowedPathPrefixes: readonly string[];
}

export class GenericRestAdapter extends SaasOutAdapter<RestInput> {
  readonly name = 'saas-generic-rest';
  constructor(private readonly opt: RestOptions) {
    super(opt);
  }
  protected build(i: RestInput): Pick<HttpRequest, 'method' | 'path' | 'body'> {
    if (i.method !== 'POST' && i.method !== 'PUT') throw new SaasValidationError('Dozwolone metody: POST, PUT.');
    const p = i.path;
    if (!p.startsWith('/') || p.startsWith('//') || p.includes('..') || p.includes('\\') || /[\s#]/.test(p) || p.includes('://')) {
      throw new SaasValidationError('Niepoprawna sciezka.');
    }
    const base = p.split('?')[0]!;
    if (!this.opt.allowedPathPrefixes.some((x) => base === x || base.startsWith(x.endsWith('/') ? x : `${x}/`))) {
      throw new SaasValidationError('Sciezka poza dozwolonymi prefiksami.');
    }
    const body = JSON.stringify(i.body);
    if (body.length > 100_000) throw new SaasValidationError('Cialo za duze (max 100 kB).');
    return { method: i.method, path: p, body };
  }
}

// ---------- Dopisywanie wierszy (styl Google Sheets values.append) ----------

export type Cell = string | number | boolean | null;
export interface SheetsAppendInput {
  spreadsheetId: string;
  /** Zakres A1, np. Arkusz1!A:D. */
  range: string;
  values: Cell[][];
}

const FORMULA_START = /^[=+\-@\t\r]/;

export class SheetsAppendAdapter extends SaasOutAdapter<SheetsAppendInput> {
  readonly name = 'saas-sheets-append';
  constructor(opt: SaasAdapterOptions) {
    super(opt);
  }
  protected build(i: SheetsAppendInput): Pick<HttpRequest, 'method' | 'path' | 'body'> {
    if (!/^[A-Za-z0-9_-]{10,100}$/.test(i.spreadsheetId)) throw new SaasValidationError('Niepoprawny spreadsheetId.');
    if (!/^[\p{L}\p{N}_ .-]{1,60}(![A-Z]{1,3}\d*(:[A-Z]{1,3}\d*)?)?$/u.test(i.range)) throw new SaasValidationError('Niepoprawny zakres A1.');
    if (i.values.length < 1 || i.values.length > 500) throw new SaasValidationError('Wiersze: 1-500.');
    const values = i.values.map((row) => {
      if (row.length < 1 || row.length > 50) throw new SaasValidationError('Kolumny: 1-50.');
      // Ochrona przed formula injection: tekst zaczynajacy sie od = + - @ dostaje apostrof.
      return row.map((c) => (typeof c === 'string' ? (FORMULA_START.test(c) ? `'${c}` : c.slice(0, 5000)) : c));
    });
    const path = `/v4/spreadsheets/${i.spreadsheetId}/values/${encodeURIComponent(i.range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;
    return { method: 'POST', path, body: JSON.stringify({ values }) };
  }
}

// ---------- Fake transport (testy, bez sieci) ----------

export class FakeSaasTransport implements HttpTransport {
  readonly requests: HttpRequest[] = [];
  readonly script: number[] = [];
  async request(req: HttpRequest): Promise<HttpResponse> {
    this.requests.push(req);
    return { status: this.script.shift() ?? 200, headers: {}, body: '{}' };
  }
}
export { connectorManifest } from './manifest.js';
