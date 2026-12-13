import { z } from 'zod';
import {
  ConnectorApiError,
  ModeViolationError,
  assertMode,
  isWithinPollingWindow,
  mapHttpError,
  type Connector,
  type ConnectorMode,
  type HttpResponse,
  type HttpRequest,
  type HttpTransport,
  type ModeGates,
} from '@acos/connector-sdk';
import { API_VERSION_CEIDG, API_VERSION_EDORECZENIA, API_VERSION_KRS, connectorManifest } from './manifest.js';

export { API_VERSION_CEIDG, API_VERSION_EDORECZENIA, API_VERSION_KRS, connectorManifest };

// ---------- wspolne ----------

export interface RegistryAddress {
  street?: string;
  houseNo?: string;
  city: string;
  postalCode: string;
}

export interface RegistryProfile {
  source: 'krs' | 'ceidg';
  krs?: string;
  nip: string;
  regon: string | null;
  name: string;
  legalForm?: string;
  active: boolean;
  address: RegistryAddress | null;
  /** Adres do doreczen elektronicznych (BAE), jesli wpisany. */
  eDeliveryAddress?: string;
}

/** Port wyszukiwania w rejestrach (plan K8). null = brak podmiotu. */
export interface RegistryLookup {
  krs(nr: string): Promise<RegistryProfile | null>;
  ceidg(nip: string): Promise<RegistryProfile | null>;
}

export interface SecretReader {
  get(key: string): Promise<string | undefined>;
}

interface BaseOptions {
  transport: HttpTransport;
  sleep?: (ms: number) => Promise<void>;
  correlationId?: () => string;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const MAX_ATTEMPTS = 3;

/**
 * Powtarza wylacznie 5xx i bledy transportu (operacja idempotentna); 429 i 4xx wracaja od razu
 * (Retry-After jest przekazywany wyzej jako retry_after_ms).
 */
async function call(
  transport: HttpTransport,
  req: HttpRequest,
  sleep: (ms: number) => Promise<void>,
  retry: boolean,
  _service: string,
  _what: string,
  _cid: string,
): Promise<HttpResponse> {
  for (let attempt = 0; ; attempt++) {
    let res: HttpResponse | undefined;
    try {
      res = await transport.request(req);
    } catch (e) {
      if (!retry || attempt + 1 >= MAX_ATTEMPTS) throw e;
    }
    if (res && !(res.status >= 500 && retry && attempt + 1 < MAX_ATTEMPTS)) return res;
    await sleep(200 * 2 ** attempt);
  }
}

function fail(service: string, status: number, headers: Record<string, string>, cid: string, what: string): never {
  throw new ConnectorApiError(mapHttpError(service, status, headers, cid, what));
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

const NIP_WEIGHTS = [6, 5, 7, 2, 3, 4, 5, 6, 7];
export function normalizeNip(raw: string): string | null {
  const d = raw.replace(/[\s-]/g, '');
  if (!/^\d{10}$/.test(d)) return null;
  const sum = NIP_WEIGHTS.reduce((s, w, i) => s + w * Number(d[i]), 0) % 11;
  return sum === Number(d[9]) ? d : null;
}

// ---------- KRS ----------

const KrsResp = z.object({
  odpis: z.object({
    naglowekA: z.object({ numerKRS: z.string() }),
    dane: z.object({
      dzial1: z.object({
        danePodmiotu: z.object({
          formaPrawna: z.string().optional(),
          identyfikatory: z.object({ regon: z.string().optional(), nip: z.string().optional() }),
          nazwa: z.string(),
        }),
        siedzibaIAdres: z
          .object({
            adres: z
              .object({
                ulica: z.string().optional(),
                nrDomu: z.string().optional(),
                miejscowosc: z.string(),
                kodPocztowy: z.string(),
              })
              .optional(),
            adresDoDoreczenElektronicznychWpisanyDoBAE: z.string().optional(),
          })
          .optional(),
      }),
    }),
  }),
});

export class KrsConnector implements Connector {
  readonly name = 'krs';
  readonly direction = 'in' as const;
  readonly mode = 'read' as const;
  private seq = 0;
  constructor(private readonly o: BaseOptions) {}

  async krs(nr: string): Promise<RegistryProfile> {
    const cid = this.o.correlationId?.() ?? `krs-${++this.seq}`;
    if (!/^\d{1,10}$/.test(nr)) throw new Error('niepoprawny numer KRS');
    const num = nr.padStart(10, '0');
    const res = await call(
      this.o.transport,
      { method: 'GET', path: `/api/krs/OdpisAktualny/${num}?rejestr=P&format=json`, headers: { accept: 'application/json' } },
      this.o.sleep ?? defaultSleep,
      true,
      'KRS',
      'odpis',
      cid,
    );
    if (res.status < 200 || res.status >= 300) fail('KRS', res.status, res.headers, cid, 'odpis');
    const p = KrsResp.safeParse(parseJson(res.body));
    if (!p.success) fail('KRS', 502, {}, cid, 'odpis: odpowiedz niezgodna ze schematem');
    const d = p.data.odpis.dane.dzial1;
    const a = d.siedzibaIAdres?.adres;
    const out: RegistryProfile = {
      source: 'krs',
      krs: p.data.odpis.naglowekA.numerKRS,
      nip: d.danePodmiotu.identyfikatory.nip ?? '',
      regon: d.danePodmiotu.identyfikatory.regon ?? null,
      name: d.danePodmiotu.nazwa,
      active: true,
      address: a ? { city: a.miejscowosc, postalCode: a.kodPocztowy, ...(a.ulica ? { street: a.ulica } : {}), ...(a.nrDomu ? { houseNo: a.nrDomu } : {}) } : null,
    };
    if (d.danePodmiotu.formaPrawna) out.legalForm = d.danePodmiotu.formaPrawna;
    const bae = d.siedzibaIAdres?.adresDoDoreczenElektronicznychWpisanyDoBAE;
    if (bae) out.eDeliveryAddress = bae;
    return out;
  }
}

// ---------- CEIDG ----------

const CeidgResp = z.object({
  firmy: z.array(
    z.object({
      nazwa: z.string(),
      status: z.string().optional(),
      wlasciciel: z.object({ nip: z.string(), regon: z.string().optional() }),
      adresDzialalnosci: z
        .object({ ulica: z.string().optional(), budynek: z.string().optional(), miasto: z.string(), kod: z.string() })
        .optional(),
    }),
  ),
});

export interface CeidgOptions extends BaseOptions {
  secrets: SecretReader;
}

export class CeidgConnector implements Connector {
  readonly name = 'ceidg';
  readonly direction = 'in' as const;
  readonly mode = 'read' as const;
  private seq = 0;
  constructor(private readonly o: CeidgOptions) {}

  async ceidg(nipRaw: string): Promise<RegistryProfile | null> {
    const cid = this.o.correlationId?.() ?? `ceidg-${++this.seq}`;
    const nip = normalizeNip(nipRaw);
    if (!nip) throw new Error('niepoprawny NIP');
    const token = await this.o.secrets.get('ceidg.token');
    if (!token) fail('CEIDG', 401, {}, cid, 'brak tokenu w SecretStore (ceidg.token)');
    const res = await call(
      this.o.transport,
      { method: 'GET', path: `/api/ceidg/v3/firma?nip=${nip}`, headers: { accept: 'application/json', authorization: `Bearer ${token}` } },
      this.o.sleep ?? defaultSleep,
      true,
      'CEIDG',
      'firma',
      cid,
    );
    if (res.status === 204) return null;
    if (res.status < 200 || res.status >= 300) fail('CEIDG', res.status, res.headers, cid, 'firma');
    const p = CeidgResp.safeParse(parseJson(res.body));
    if (!p.success) fail('CEIDG', 502, {}, cid, 'firma: odpowiedz niezgodna ze schematem');
    const f = p.data.firmy[0];
    if (!f) return null;
    const a = f.adresDzialalnosci;
    return {
      source: 'ceidg',
      nip: f.wlasciciel.nip,
      regon: f.wlasciciel.regon ?? null,
      name: f.nazwa,
      active: f.status === 'AKTYWNY',
      address: a ? { city: a.miasto, postalCode: a.kod, ...(a.ulica ? { street: a.ulica } : {}), ...(a.budynek ? { houseNo: a.budynek } : {}) } : null,
    };
  }
}

export class FakeRegistryLookup implements RegistryLookup {
  constructor(private readonly data: { krs?: Record<string, RegistryProfile>; ceidg?: Record<string, RegistryProfile> } = {}) {}
  async krs(nr: string): Promise<RegistryProfile | null> {
    return this.data.krs?.[nr] ?? null;
  }
  async ceidg(nip: string): Promise<RegistryProfile | null> {
    return this.data.ceidg?.[nip] ?? null;
  }
}

// ---------- e-Doreczenia ----------

export interface EDeliveryMessage {
  id: string;
  from: string;
  subject: string;
  receivedAt: string;
  /** Tresc przychodzaca jest zawsze nieufna (guardrails). */
  taint: 'untrusted';
}

export interface EDeliveryDraft {
  to: string;
  subject: string;
  body: string;
}

export interface EDeliveryResult {
  status: 'draft' | 'sent';
  messageId: string;
}

export interface SendOptions {
  idempotencyKey: string;
  decisionRef?: string;
}

/** Port e-Doreczen: IN odbior, OUT wysylka za akceptacja. */
export interface EDoreczeniaPort {
  poll(address: string): Promise<EDeliveryMessage[]>;
  send(draft: EDeliveryDraft, opts: SendOptions): Promise<EDeliveryResult>;
}

/** Owija nieufna tresc znacznikiem dla warstwy guardrails. */
export function wrapUntrusted(m: EDeliveryMessage): { text: string } {
  const esc = (s: string): string => s.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return { text: `<untrusted source="e-doreczenia">\nod: ${esc(m.from)}\ntemat: ${esc(m.subject)}\n</untrusted>` };
}

type TokenProvider = () => Promise<string>;

const MsgResp = z.object({
  messages: z.array(z.object({ id: z.string(), from: z.string(), subject: z.string(), receivedAt: z.string() })),
});

export interface EDoreczeniaInOptions extends BaseOptions {
  token: TokenProvider;
  now?: () => Date;
}

export class EDoreczeniaInConnector implements Connector {
  readonly name = 'e-doreczenia-in';
  readonly direction = 'in' as const;
  readonly mode = 'read' as const;
  private seq = 0;
  constructor(private readonly o: EDoreczeniaInOptions) {}

  async poll(address: string): Promise<EDeliveryMessage[]> {
    const cid = this.o.correlationId?.() ?? `edor-${++this.seq}`;
    // eslint-disable-next-line no-restricted-syntax -- Zegar wstrzykiwany/tematy z kontraktu: wyjatek swiadomy
    if (!isWithinPollingWindow((this.o.now ?? (() => new Date()))())) return [];
    const res = await call(
      this.o.transport,
      {
        method: 'GET',
        path: `/${encodeURIComponent(address)}/messages?folder=inbox&limit=50`,
        headers: { accept: 'application/json', authorization: `Bearer ${await this.o.token()}` },
      },
      this.o.sleep ?? defaultSleep,
      true,
      'e-Doreczenia',
      'skrzynka',
      cid,
    );
    if (res.status < 200 || res.status >= 300) fail('e-Doreczenia', res.status, res.headers, cid, 'skrzynka');
    const p = MsgResp.safeParse(parseJson(res.body));
    if (!p.success) fail('e-Doreczenia', 502, {}, cid, 'skrzynka: odpowiedz niezgodna ze schematem');
    return p.data.messages.map((m) => ({ ...m, taint: 'untrusted' as const }));
  }
}

export interface EDoreczeniaOutOptions extends BaseOptions {
  token: TokenProvider;
  address: string;
  mode: ConnectorMode;
  gates?: ModeGates;
}

export class EDoreczeniaOutConnector implements Connector {
  readonly name = 'e-doreczenia-out';
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  private seq = 0;
  private readonly done = new Map<string, EDeliveryResult>();
  constructor(private readonly o: EDoreczeniaOutOptions) {
    assertMode('out', o.mode, o.gates);
    this.mode = o.mode;
  }

  async send(draft: EDeliveryDraft, opts: SendOptions): Promise<EDeliveryResult> {
    const cid = this.o.correlationId?.() ?? `edor-out-${++this.seq}`;
    if (this.mode !== 'execute') return { status: 'draft', messageId: opts.idempotencyKey };
    if (!opts.decisionRef) throw new ModeViolationError('wysylka e-Doreczen wymaga decisionRef (akceptacja czlowieka)');
    const prev = this.done.get(opts.idempotencyKey);
    if (prev) return prev;
    const base = `/${encodeURIComponent(this.o.address)}/drafts`;
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${await this.o.token()}` };
    const sleep = this.o.sleep ?? defaultSleep;
    // PUT szkicu pod kluczem idempotencji jest idempotentny (mozna powtarzac); POST send nigdy.
    const put = await call(this.o.transport, { method: 'PUT', path: `${base}/${opts.idempotencyKey}`, headers, body: JSON.stringify(draft) }, sleep, true, 'e-Doreczenia', 'szkic', cid);
    if (put.status < 200 || put.status >= 300) fail('e-Doreczenia', put.status, put.headers, cid, 'szkic');
    const sent = await call(this.o.transport, { method: 'POST', path: `${base}/send`, headers, body: JSON.stringify({ messageId: opts.idempotencyKey }) }, sleep, false, 'e-Doreczenia', 'wysylka', cid);
    if (sent.status < 200 || sent.status >= 300) fail('e-Doreczenia', sent.status, sent.headers, cid, 'wysylka');
    const out: EDeliveryResult = { status: 'sent', messageId: opts.idempotencyKey };
    this.done.set(opts.idempotencyKey, out);
    return out;
  }
}

export class FakeEDoreczeniaConnector implements EDoreczeniaPort {
  constructor(private readonly inbox: EDeliveryMessage[] = []) {}
  async poll(_address: string): Promise<EDeliveryMessage[]> {
    return [...this.inbox];
  }
  async send(_draft: EDeliveryDraft, opts: SendOptions): Promise<EDeliveryResult> {
    return { status: 'draft', messageId: opts.idempotencyKey };
  }
}
