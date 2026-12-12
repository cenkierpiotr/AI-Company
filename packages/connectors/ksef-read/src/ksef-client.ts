import { createPublicKey, publicEncrypt, constants } from 'node:crypto';
import { z } from 'zod';
import type { HttpResponse, HttpTransport } from '@acos/connector-sdk';
import { KsefApiError, mapKsefError } from './errors.js';
import type { SessionCrypto } from './config.js';
import type { InvoiceMetadata, InvoiceQuery, InvoiceSource } from './types.js';

/** Szyfruje token KSeF wraz ze znacznikiem czasu wyzwania (RSA-OAEP SHA-256, klucz publiczny MF). */
export type TokenEncryptor = (ksefToken: string, challengeTimestampMs: number) => string;

export function rsaOaepEncryptor(publicKeyPem: string): TokenEncryptor {
  const key = createPublicKey(publicKeyPem);
  return (token, ts) =>
    publicEncrypt(
      { key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      Buffer.from(`${token}|${ts}`, 'utf8'),
    ).toString('base64');
}

const Challenge = z.object({ challenge: z.string(), timestampMs: z.number() });
const AuthInit = z.object({ referenceNumber: z.string(), authenticationToken: z.object({ token: z.string() }) });
const AuthStatus = z.object({ status: z.object({ code: z.number() }) });
const TokenInfo = z.object({ token: z.string(), validUntil: z.string() });
/** /auth/token/redeem zwraca oba tokeny (wymagane), /auth/token/refresh tylko accessToken. */
const RedeemTokens = z.object({ accessToken: TokenInfo, refreshToken: TokenInfo });
const RefreshTokens = z.object({ accessToken: TokenInfo });
type Tokens = { accessToken: z.infer<typeof TokenInfo>; refreshToken?: z.infer<typeof TokenInfo> };
const MetaPage = z.object({
  hasMore: z.boolean(),
  /** true = osiagnieto limit 10 000 wynikow zapytania (wyniki niepelne). */
  isTruncated: z.boolean().optional(),
  invoices: z.array(
    z.object({
      ksefNumber: z.string(),
      invoiceNumber: z.string(),
      issueDate: z.string(),
      seller: z.object({ nip: z.string() }),
      grossAmount: z.number(),
      currency: z.string(),
    }),
  ),
});

/** Numer KSeF wg OpenAPI 2.0: NIP-RRRRMMDD-XXXXXX-XXXXXX-XX (35 znakow; 36 dla zgodnosci z KSeF 1.0). */
export const KSEF_NUMBER =
  /^([1-9](\d[1-9]|[1-9]\d)\d{7})-(20[2-9][0-9]|2[1-9]\d{2}|[3-9]\d{3})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])-([0-9A-F]{6})-?([0-9A-F]{6})-([0-9A-F]{2})$/;
/** Numer referencyjny KSeF 2.0 ma dokladnie 36 znakow. */
const REFERENCE = /^[0-9A-Za-z-]{36}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Maks. okres zapytania o metadane: 100 dni (OpenAPI InvoiceQueryFilters.dateRange). */
function assertRange(from: string, to: string): void {
  const f = Date.parse(`${from}T00:00:00Z`);
  const t = Date.parse(`${to}T23:59:59Z`);
  if (!DAY.test(from) || !DAY.test(to) || Number.isNaN(f) || Number.isNaN(t) || t < f || t - f > 100 * 86_400_000) {
    throw new KsefApiError(mapKsefError(400, {}, 'ksef-range', 'zakres dat musi miec 1-100 dni (YYYY-MM-DD)'));
  }
}

export interface KsefClientOptions {
  transport: HttpTransport;
  /** NIP kontekstu (firma, ktorej faktury kosztowe pobieramy). */
  contextNip: string;
  /** Token KSeF z uprawnieniem tylko do odczytu faktur (kryterium f). Nigdy nie logowany. */
  ksefToken: string;
  encrypt: TokenEncryptor;
  now: () => Date;
  correlationId?: () => string;
  /** Zapas przed wygasnieciem tokenu dostepowego, domyslnie 60 s. */
  skewMs?: number;
  /** Oczekiwanie miedzy odpytaniami statusu uwierzytelnienia (domyslnie setTimeout). */
  sleep?: (ms: number) => Promise<void>;
  /** Maks. liczba odpytan statusu uwierzytelnienia (domyslnie 20). */
  maxAuthPolls?: number;
}

/** Adapter `ksef-api` (tylko odczyt). Sesja i odswiezanie bez interakcji czlowieka (kryterium e). */
export class KsefApiSource implements InvoiceSource {
  readonly name = 'ksef-api';
  private access: { token: string; validUntil: number } | null = null;
  private refresh: { token: string; validUntil: number } | null = null;
  private seq = 0;

  constructor(private readonly o: KsefClientOptions) {}

  private cid(): string {
    return this.o.correlationId?.() ?? `ksef-${++this.seq}`;
  }

  private fail(res: HttpResponse, what: string): never {
    throw new KsefApiError(mapKsefError(res.status, res.headers, this.cid(), what));
  }

  private async json<T>(res: HttpResponse, schema: z.ZodType<T>, what: string): Promise<T> {
    if (res.status < 200 || res.status >= 300) this.fail(res, what);
    const parsed = schema.safeParse(JSON.parse(res.body));
    if (!parsed.success) {
      throw new KsefApiError(mapKsefError(502, {}, this.cid(), `${what}: odpowiedz niezgodna ze schematem`));
    }
    return parsed.data;
  }

  private store(t: Tokens): void {
    this.access = { token: t.accessToken.token, validUntil: Date.parse(t.accessToken.validUntil) };
    if (t.refreshToken) this.refresh = { token: t.refreshToken.token, validUntil: Date.parse(t.refreshToken.validUntil) };
  }

  private async authenticate(): Promise<void> {
    const ch = await this.json(await this.o.transport.request({ method: 'POST', path: '/auth/challenge' }), Challenge, 'challenge');
    const init = await this.json(
      await this.o.transport.request({
        method: 'POST',
        path: '/auth/ksef-token',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          challenge: ch.challenge,
          contextIdentifier: { type: 'Nip', value: this.o.contextNip },
          encryptedToken: this.o.encrypt(this.o.ksefToken, ch.timestampMs),
        }),
      }),
      AuthInit,
      'ksef-token',
    );
    const max = this.o.maxAuthPolls ?? 20;
    const sleep = this.o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    for (let i = 0; ; i++) {
      const st = await this.json(
        await this.o.transport.request({
          method: 'GET',
          path: `/auth/${init.referenceNumber}`,
          headers: { authorization: `Bearer ${init.authenticationToken.token}` },
        }),
        AuthStatus,
        'auth-status',
      );
      // 100 = w toku, 200 = sukces, pozostale (415, 425, 450...) = niepowodzenie.
      if (st.status.code === 200) break;
      if (st.status.code !== 100 || i + 1 >= max) {
        throw new KsefApiError(mapKsefError(401, {}, this.cid(), `uwierzytelnianie nie zakonczone (status ${st.status.code})`));
      }
      await sleep(1000);
    }
    const tokens = await this.json(
      await this.o.transport.request({
        method: 'POST',
        path: '/auth/token/redeem',
        headers: { authorization: `Bearer ${init.authenticationToken.token}` },
      }),
      RedeemTokens,
      'token-redeem',
    );
    this.store(tokens);
  }

  private async refreshAccess(): Promise<void> {
    const r = this.refresh;
    if (!r || r.validUntil <= this.o.now().getTime()) return this.authenticate();
    const res = await this.o.transport.request({
      method: 'POST',
      path: '/auth/token/refresh',
      headers: { authorization: `Bearer ${r.token}` },
    });
    if (res.status === 401) return this.authenticate();
    this.store(await this.json(res, RefreshTokens, 'token-refresh'));
  }

  private async ensureAccess(): Promise<string> {
    const skew = this.o.skewMs ?? 60_000;
    if (!this.access) await this.authenticate();
    else if (this.access.validUntil - skew <= this.o.now().getTime()) await this.refreshAccess();
    return (this.access as { token: string }).token;
  }

  /** Zadanie z jednokrotnym ponowieniem po 401 (odswiezenie sesji). */
  private async authed(req: { method: 'GET' | 'POST'; path: string; body?: string; headers?: Record<string, string> }): Promise<HttpResponse> {
    const send = async (): Promise<HttpResponse> => {
      const token = await this.ensureAccess();
      return this.o.transport.request({
        ...req,
        headers: { ...req.headers, authorization: `Bearer ${token}`, ...(req.body ? { 'content-type': 'application/json' } : {}) },
      });
    };
    let res = await send();
    if (res.status === 401) {
      await this.refreshAccess();
      res = await send();
    }
    return res;
  }

  /** Zadanie z sesja (Bearer) i ponowieniem po 401; dla modulu eksportu paczek. */
  request(req: { method: 'GET' | 'POST'; path: string; body?: string; headers?: Record<string, string> }): Promise<HttpResponse> {
    return this.authed(req);
  }

  async list(q: InvoiceQuery): Promise<InvoiceMetadata[]> {
    const out: InvoiceMetadata[] = [];
    const size = Math.min(250, Math.max(10, q.pageSize ?? 100));
    assertRange(q.from, q.to);
    for (let offset = 0; ; offset++) {
      const res = await this.authed({
        method: 'POST',
        path: `/invoices/query/metadata?pageOffset=${offset}&pageSize=${size}`,
        body: JSON.stringify({ subjectType: 'Subject2', dateRange: { dateType: 'Issue', from: `${q.from}T00:00:00Z`, to: `${q.to}T23:59:59Z` } }),
      });
      const page = await this.json(res, MetaPage, 'lista faktur');
      for (const i of page.invoices) {
        if (!Number.isFinite(i.grossAmount)) throw new KsefApiError(mapKsefError(502, {}, this.cid(), 'niepoprawna kwota w metadanych'));
        out.push({
          ksefNumber: i.ksefNumber,
          invoiceNumber: i.invoiceNumber,
          issueDate: i.issueDate,
          sellerNip: i.seller.nip,
          grossMinor: Math.round(i.grossAmount * 100),
          currency: i.currency,
        });
      }
      if (!page.hasMore) {
        if (page.isTruncated) {
          throw new KsefApiError(mapKsefError(422, {}, this.cid(), 'wyniki obciete do 10000, zawez zakres dat'));
        }
        break;
      }
    }
    return out;
  }

  async fetchXml(ksefNumber: string): Promise<string> {
    if (!KSEF_NUMBER.test(ksefNumber)) {
      throw new KsefApiError(mapKsefError(400, {}, this.cid(), 'niepoprawny numer KSeF'));
    }
    const res = await this.authed({ method: 'GET', path: `/invoices/ksef/${ksefNumber}`, headers: { accept: 'application/xml' } });
    if (res.status < 200 || res.status >= 300) this.fail(res, 'pobranie faktury');
    return res.body;
  }

  /** Otwiera sesje interaktywna FA(3). Zwraca numer referencyjny sesji. */
  async openSession(crypto: SessionCrypto): Promise<string> {
    const res = await this.authed({
      method: 'POST',
      path: '/sessions/online',
      body: JSON.stringify({ formCode: { systemCode: 'FA (3)', schemaVersion: '1-0E', value: 'FA' }, encryption: crypto.encryption }),
    });
    return (await this.json(res, z.object({ referenceNumber: z.string() }), 'otwarcie sesji')).referenceNumber;
  }

  /** Wysyla fakture (XML FA(3)) w otwartej sesji. Zwraca numer referencyjny faktury. */
  async sendInvoice(sessionRef: string, crypto: SessionCrypto, xml: string): Promise<string> {
    this.assertRef(sessionRef);
    const res = await this.authed({
      method: 'POST',
      path: `/sessions/online/${sessionRef}/invoices`,
      body: JSON.stringify(crypto.encryptInvoice(xml)),
    });
    return (await this.json(res, z.object({ referenceNumber: z.string() }), 'wysylka faktury')).referenceNumber;
  }

  async closeSession(sessionRef: string): Promise<void> {
    this.assertRef(sessionRef);
    const res = await this.authed({ method: 'POST', path: `/sessions/online/${sessionRef}/close` });
    if (res.status < 200 || res.status >= 300) this.fail(res, 'zamkniecie sesji');
  }

  /** Status wyslanej faktury (kod 200 = przyjeta, ksefNumber po przyjeciu). */
  async invoiceStatus(sessionRef: string, invoiceRef: string): Promise<{ code: number; ksefNumber?: string }> {
    this.assertRef(sessionRef);
    this.assertRef(invoiceRef);
    const res = await this.authed({ method: 'GET', path: `/sessions/${sessionRef}/invoices/${invoiceRef}` });
    const p = await this.json(
      res,
      z.object({ status: z.object({ code: z.number() }), ksefNumber: z.string().optional() }),
      'status faktury',
    );
    return p.ksefNumber === undefined ? { code: p.status.code } : { code: p.status.code, ksefNumber: p.ksefNumber };
  }

  private assertRef(ref: string): void {
    if (!REFERENCE.test(ref)) throw new KsefApiError(mapKsefError(400, {}, this.cid(), 'niepoprawny numer referencyjny'));
  }
}
