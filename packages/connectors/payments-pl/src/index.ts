import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  ConnectorApiError,
  OAuth2Client,
  assertMode,
  mapHttpError,
  withRetry,
  type Connector,
  type ConnectorMode,
  type HttpResponse,
  type HttpTransport,
  type ModeGates,
  type SecretStore,
} from '@acos/connector-sdk';
import { P24_BASE_PATH, PAYU_BASE_PATH } from './manifest.js';

export { API_VERSION, P24_BASE_PATH, PAYU_BASE_PATH, connectorManifest } from './manifest.js';

// Zbudowany wg dokumentacji dostawcow (developers.przelewy24.pl, developers.payu.com),
// niezweryfikowany na zywo: brak kont testowych. Podpisy webhookow sa po stronie K2
// (apps/core/src/webhooks/inbound/verifiers); ten pakiet odpowiada za strone "out".

export interface CreatePaymentRequest {
  /** Referencja wlasna (np. numer faktury); trafia do orderId (P24, jako sessionId) / extOrderId (PayU). */
  reference: string;
  amountMinor: bigint;
  /** Kod ISO 4217, np. PLN. */
  currency: string;
  description: string;
  /** URL powrotu po platnosci (P24 urlReturn; PayU nie używa, platnosc wraca przez redirect). */
  successUrl: string;
  cancelUrl: string;
  /** Opcjonalny wlasny klucz idempotencji; domyslnie wyliczany deterministycznie. */
  idempotencyKey?: string;
  /** Email klienta; wymagany przez P24 (register) i PayU (buyer.email). */
  email?: string;
  /** IP klienta; wymagane przez PayU (customerIp). */
  customerIp?: string;
}

export interface PaymentReceipt {
  redirectUrl: string;
  providerRef: string;
}

/** Stan abstrakcyjny wspolny dla bramek PL (spójny z payments-stripe). */
export type PaymentState = 'open' | 'paid' | 'expired' | 'unpaid' | 'refunded';

export interface PaymentStatus {
  providerRef: string;
  state: PaymentState;
  /** Surowy status u dostawcy. */
  raw: string;
}

export interface RefundReceipt {
  refundId: string;
  status: string;
  amountMinor: bigint;
}

/** Port wspolny dla bramek platnosci online (plan K15-K16). */
export interface PaymentsPort {
  createPayment(req: CreatePaymentRequest): Promise<PaymentReceipt>;
  refund(providerRef: string, amountMinor: bigint, idempotencyKey?: string): Promise<RefundReceipt>;
  status(providerRef: string): Promise<PaymentStatus>;
}

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const sha384 = (s: string): string => createHash('sha384').update(s).digest('hex');

/** Klucz idempotencji dla Przelewy24 (referencja + kwota + waluta). */
export function p24Key(req: Pick<CreatePaymentRequest, 'reference' | 'amountMinor' | 'currency'>): string {
  return sha(`przelewy24|${req.reference}|${req.amountMinor.toString()}|${req.currency.toLowerCase()}`);
}

/** Klucz idempotencji dla PayU (referencja + kwota + waluta). */
export function payuKey(req: Pick<CreatePaymentRequest, 'reference' | 'amountMinor' | 'currency'>): string {
  return sha(`payu|${req.reference}|${req.amountMinor.toString()}|${req.currency.toLowerCase()}`);
}

function isCurrency(c: string): boolean {
  return /^[A-Za-z]{3}$/.test(c);
}

/** Kwota w groszach -> łancuch w jednostkach glownych ("123.00"), wymagany przez PayU (totalAmount). */
export function toMajorUnits(amountMinor: bigint): string {
  const negative = amountMinor < 0n;
  const abs = negative ? -amountMinor : amountMinor;
  const whole = abs / 100n;
  const rest = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${rest}`;
}

function bigintFromString(v: string): bigint {
  if (!/^-?[0-9]+(\.[0-9]+)?$/.test(v)) throw new Error(`niepoprawna kwota: ${v}`);
  const [w, f] = v.split('.');
  const frac = (f ?? '').padEnd(2, '0').slice(0, 2);
  return BigInt(`${w}${frac}`);
}

// ==================== Przelewy24 (REST, X-API-KEY, kwoty w groszach) ====================

/**
 * Podpis rejestracji transakcji: SHA-384 z JSON-a {sessionId, merchantId, amount, currency, crc}.
 * `amount` to lancuch w jednostkach glownych ("10.00") spójny z notyfikacja urlStatus (K2).
 * Źródło: https://developers.przelewy24.pl/ (kolejność i forma do potwierdzenia na koncie sandbox).
 */
export function p24RegisterSign(input: { sessionId: string; merchantId: number; amountMinor: bigint; currency: string; crc: string }): string {
  return sha384(
    JSON.stringify({
      sessionId: input.sessionId,
      merchantId: input.merchantId,
      amount: toMajorUnits(input.amountMinor),
      currency: input.currency.toUpperCase(),
      crc: input.crc,
    }),
  );
}

/** Dane z notyfikacji urlStatus (K2: Przelewy24Verifier); wartosci surowe, by podpis dalo sie odtworzyc. */
export interface P24WebhookData {
  sessionId: string;
  orderId: string;
  [key: string]: unknown;
}

const P24_WEBHOOK = z.object({ sessionId: z.string(), orderId: z.string() }).passthrough();

/**
 * Wyciaga dane do potwierdzenia transakcji z ciala notyfikacji urlStatus.
 * Wywolywac WYLACZNIE po Przelewy24Verifier.verify() == ok. Zwraca null dla niepoprawnego ciala.
 */
export function parsePrzelewy24Event(rawBody: Buffer): P24WebhookData | null {
  let json: unknown;
  try {
    json = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return null;
  }
  const p = P24_WEBHOOK.safeParse(json);
  return p.success ? p.data : null;
}

const P24_REGISTER_RESP = z
  .object({
    data: z.object({ token: z.string().optional() }).passthrough().optional(),
    token: z.string().optional(),
    transactionId: z.string().optional(),
    url: z.string().optional(),
  })
  .passthrough();
const P24_GENERIC_RESP = z.object({ status: z.string().optional() }).passthrough();

export interface Przelewy24Options {
  transport: HttpTransport;
  secrets: SecretStore;
  /** Identyfikator sprzedawcy (merchantId). */
  merchantId: number;
  /** Identyfikator punktu platnosci; domyslnie merchantId. */
  posId?: number;
  /** Host strony platnosci (do URL-u powrotu po register, /trnRequest/{token}). */
  redirectBase?: string;
  /** Adres notyfikacji urlStatus, jesli konfigurowany per transakcja (domyslnie w panelu P24). */
  webhookUrl?: string;
  mode?: ConnectorMode;
  gates?: ModeGates;
  correlationId?: () => string;
  sleep?: (ms: number) => Promise<void>;
}

/** Konektor `out` dla Przelewy24: register + verify; draft nie wykonuje zapisow, execute wymaga bramki. */
export class Przelewy24Connector implements Connector, PaymentsPort {
  readonly name = 'przelewy24';
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  private seq = 0;

  constructor(private readonly o: Przelewy24Options) {
    this.mode = o.mode ?? 'draft';
    assertMode('out', this.mode, o.gates);
  }

  private cid(): string {
    return this.o.correlationId?.() ?? `p24-${++this.seq}`;
  }

  private async call(
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    what: string,
    body?: string,
    idempotencyKey?: string,
  ): Promise<unknown> {
    const key = (await this.o.secrets.get('przelewy24:api_key')).toString('utf8').trim();
    const cid = this.cid();
    const headers: Record<string, string> = {
      'x-api-key': key,
      accept: 'application/json',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
    };
    const doCall = async (): Promise<HttpResponse> => {
      const res = await this.o.transport.request({ method, path, headers, ...(body !== undefined ? { body } : {}) });
      if (res.status < 200 || res.status >= 300) {
        throw new ConnectorApiError(mapHttpError('przelewy24', res.status, res.headers, cid, what));
      }
      return res;
    };
    const res = await withRetry(doCall, {
      maxAttempts: 3,
      baseMs: 200,
      idempotent: method === 'GET' || idempotencyKey !== undefined,
      ...(this.o.sleep ? { sleep: this.o.sleep } : {}),
    });
    try {
      return JSON.parse(res.body);
    } catch {
      throw new ConnectorApiError(mapHttpError('przelewy24', 502, {}, cid, `${what}: odpowiedz nie jest JSON`));
    }
  }

  private invalid(what: string): ConnectorApiError {
    return new ConnectorApiError(mapHttpError('przelewy24', 502, {}, this.cid(), `${what}: odpowiedz niezgodna ze schematem`));
  }

  async createPayment(req: CreatePaymentRequest): Promise<PaymentReceipt> {
    assertMode('out', this.mode, this.o.gates);
    if (this.mode !== 'execute') throw new Error('createPayment wymaga trybu execute');
    if (req.amountMinor <= 0n) throw new Error('kwota musi byc dodatnia');
    if (!isCurrency(req.currency)) throw new Error('niepoprawna waluta');
    if (!req.email) throw new Error('P24 wymaga email klienta');
    const sessionId = req.idempotencyKey ?? p24Key(req);
    const crc = (await this.o.secrets.get('przelewy24:crc')).toString('utf8').trim();
    const body = JSON.stringify({
      merchantId: this.o.merchantId,
      posId: this.o.posId ?? this.o.merchantId,
      sessionId,
      amount: toMajorUnits(req.amountMinor),
      currency: req.currency.toUpperCase(),
      description: req.description,
      email: req.email,
      urlReturn: req.successUrl,
      ...(this.o.webhookUrl ? { urlStatus: this.o.webhookUrl } : {}),
      sign: p24RegisterSign({ sessionId, merchantId: this.o.merchantId, amountMinor: req.amountMinor, currency: req.currency, crc }),
    });
    const json = await this.call('POST', `${P24_BASE_PATH}/transaction/register`, 'createPayment', body, sessionId);
    const p = P24_REGISTER_RESP.safeParse(json);
    if (!p.success) throw this.invalid('createPayment');
    const token = p.data.data?.token ?? p.data.token ?? p.data.transactionId;
    if (!token) throw this.invalid('createPayment');
    const redirectUrl = p.data.url ?? `${this.o.redirectBase ?? 'https://secure.przelewy24.pl'}/trnRequest/${token}`;
    return { redirectUrl, providerRef: sessionId };
  }

  async status(providerRef: string): Promise<PaymentStatus> {
    if (!/^[A-Za-z0-9_-]+$/.test(providerRef)) throw new Error('niepoprawny providerRef');
    const json = await this.call('GET', `${P24_BASE_PATH}/transaction/status/${providerRef}`, 'status');
    const p = P24_GENERIC_RESP.safeParse(json);
    if (!p.success) throw this.invalid('status');
    const raw = p.data.status ?? 'NEW';
    return { providerRef, state: mapP24State(raw), raw };
  }

  async refund(_providerRef: string, _amountMinor: bigint): Promise<RefundReceipt> {
    // Podstawowe REST API Przelewy24 nie udostepnia operacji zwrotu; zwrotu dokonuje sie
    // w panelu sprzedawcy. Uczciwa odmowa zamiast udawania skutku.
    throw new Error('przelewy24: zwrot nie jest dostepny w podstawowym REST API (panel dostawcy)');
  }

  /** Potwierdzenie otrzymania platnosci po notyfikacji urlStatus (PUK od K2). Tryb execute. */
  async verifyTransaction(data: P24WebhookData): Promise<PaymentStatus> {
    assertMode('out', this.mode, this.o.gates);
    if (this.mode !== 'execute') throw new Error('verifyTransaction wymaga trybu execute');
    const crc = (await this.o.secrets.get('przelewy24:crc')).toString('utf8').trim();
    const posId = this.o.posId ?? this.o.merchantId;
    const signPayload = JSON.stringify({
      merchantId: this.o.merchantId,
      posId,
      sessionId: data.sessionId,
      amount: data['amount'],
      originAmount: data['originAmount'],
      currency: data['currency'],
      orderId: data.orderId,
      methodId: data['methodId'],
      statement: data['statement'],
      crc,
    });
    const body = JSON.stringify({
      merchantId: this.o.merchantId,
      posId,
      sessionId: data.sessionId,
      amount: data['amount'],
      originAmount: data['originAmount'],
      currency: data['currency'],
      orderId: data.orderId,
      methodId: data['methodId'],
      statement: data['statement'],
      sign: sha384(signPayload),
    });
    const json = await this.call('PUT', `${P24_BASE_PATH}/transaction/verify`, 'verifyTransaction', body, data.sessionId);
    const p = P24_GENERIC_RESP.safeParse(json);
    if (!p.success) throw this.invalid('verifyTransaction');
    const raw = p.data.status ?? 'SUCCESS';
    return { providerRef: data.sessionId, state: mapP24State(raw), raw };
  }
}

function mapP24State(status: string): PaymentState {
  const s = status.toUpperCase();
  if (s === 'PAYMENT_VERIFIED' || s === 'SUCCESS') return 'paid';
  if (s === 'REFUNDED') return 'refunded';
  if (s === 'EXPIRED') return 'expired';
  if (s === 'ERROR' || s === 'CANCELED' || s === 'CANCELLED') return 'unpaid';
  return 'open';
}

// ==================== PayU (REST v2_1, OAuth2 client_credentials) ====================

const PAYU_ORDER_RESP = z
  .object({ orderId: z.string(), redirectUri: z.string().optional(), status: z.string().nullable().optional(), extOrderId: z.string().nullable().optional() })
  .passthrough();
const PAYU_ORDER_GET = z.object({ status: z.string().nullable().optional() }).passthrough();
const PAYU_REFUND_RESP = z
  .object({ refund: z.object({ refundId: z.string(), status: z.string().optional(), amount: z.string().optional() }).passthrough() })
  .passthrough();

const PAYU_EVENT = z
  .object({ orderId: z.string(), status: z.string().optional(), extOrderId: z.string().nullable().optional() })
  .passthrough();

/** Zdarzenie PayU po weryfikacji OpenPayU-Signature (K2: PayuVerifier). */
export interface PayuWebhookEvent {
  eventId: string;
  providerRef: string;
  /** extOrderId (nasza referencja) lub null. */
  reference: string | null;
  raw: string;
}

/**
 * Wywolywac WYLACZNIE po PayuVerifier.verify() == ok. Zwraca null dla niepoprawnego ciala.
 * Wyciaga tylko identyfikatory i status; wolny tekst z ciala nie jest przekazywany.
 */
export function parsePayuEvent(rawBody: Buffer): PayuWebhookEvent | null {
  let json: unknown;
  try {
    json = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return null;
  }
  const root = (json as { order?: unknown }).order ?? json;
  const p = PAYU_EVENT.safeParse(root);
  if (!p.success) return null;
  const raw = p.data.status ?? 'NEW';
  return {
    eventId: `${p.data.orderId}:${raw}`,
    providerRef: p.data.orderId,
    reference: p.data.extOrderId ?? null,
    raw,
  };
}

export interface PayuOptions {
  transport: HttpTransport;
  secrets: SecretStore;
  /** Identyfikator punktu platnosci (POS ID); w OAuth2 jest client_id. */
  posId: string;
  /** URL notyfikacji (notifyUrl), wymagany przez PayU przy kazdym zamowieniu. */
  notifyUrl: string;
  /** IP klienta, jesli nie przekazane w zadaniu (customerIp wymagane przez PayU). */
  defaultCustomerIp?: string;
  /** Host OAuth2 (domyslnie produkcja secure.payu.com; sandbox: secure.snd.payu.com). */
  oauthBaseUrl?: string;
  mode?: ConnectorMode;
  gates?: ModeGates;
  correlationId?: () => string;
  sleep?: (ms: number) => Promise<void>;
}

const PAYU_TOKEN_PATH = '/pl/standard/user/oauth/authorize';

/** Konektor `out` dla PayU: create order, status, refund; OAuth2 przez wspolny OAuth2Client z SDK. */
export class PayuConnector implements Connector, PaymentsPort {
  readonly name = 'payu';
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  private readonly token: OAuth2Client;
  private seq = 0;

  constructor(private readonly o: PayuOptions) {
    this.mode = o.mode ?? 'draft';
    assertMode('out', this.mode, o.gates);
    this.token = new OAuth2Client({
      tokenUrl: `${o.oauthBaseUrl ?? 'https://secure.payu.com'}${PAYU_TOKEN_PATH}`,
      clientId: o.posId,
      secrets: o.secrets,
      grant: 'client_credentials',
      clientSecretName: 'payu:client_secret',
      transport: o.transport,
    });
  }

  private cid(): string {
    return this.o.correlationId?.() ?? `payu-${++this.seq}`;
  }

  private async call(
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    what: string,
    body?: string,
    idempotencyKey?: string,
  ): Promise<unknown> {
    const access = await this.token.getAccessToken();
    const cid = this.cid();
    const headers: Record<string, string> = {
      authorization: `Bearer ${access}`,
      accept: 'application/json',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
    };
    const doCall = async (): Promise<HttpResponse> => {
      const res = await this.o.transport.request({ method, path, headers, ...(body !== undefined ? { body } : {}) });
      if (res.status < 200 || res.status >= 300) {
        throw new ConnectorApiError(mapHttpError('payu', res.status, res.headers, cid, what));
      }
      return res;
    };
    const res = await withRetry(doCall, {
      maxAttempts: 3,
      baseMs: 200,
      idempotent: method === 'GET' || idempotencyKey !== undefined,
      ...(this.o.sleep ? { sleep: this.o.sleep } : {}),
    });
    try {
      return JSON.parse(res.body);
    } catch {
      throw new ConnectorApiError(mapHttpError('payu', 502, {}, cid, `${what}: odpowiedz nie jest JSON`));
    }
  }

  private invalid(what: string): ConnectorApiError {
    return new ConnectorApiError(mapHttpError('payu', 502, {}, this.cid(), `${what}: odpowiedz niezgodna ze schematem`));
  }

  async createPayment(req: CreatePaymentRequest): Promise<PaymentReceipt> {
    assertMode('out', this.mode, this.o.gates);
    if (this.mode !== 'execute') throw new Error('createPayment wymaga trybu execute');
    if (req.amountMinor <= 0n) throw new Error('kwota musi byc dodatnia');
    if (!isCurrency(req.currency)) throw new Error('niepoprawna waluta');
    if (!req.email) throw new Error('payu wymaga email klienta (buyer.email)');
    const customerIp = req.customerIp ?? this.o.defaultCustomerIp;
    if (!customerIp) throw new Error('payu wymaga IP klienta (customerIp)');
    const body = JSON.stringify({
      notifyUrl: this.o.notifyUrl,
      customerIp,
      merchantPosId: this.o.posId,
      description: req.description,
      currencyCode: req.currency.toUpperCase(),
      totalAmount: toMajorUnits(req.amountMinor),
      extOrderId: req.reference,
      buyer: { email: req.email },
      products: [{ name: req.description, unitPrice: req.amountMinor.toString(), quantity: 1 }],
    });
    const json = await this.call('POST', `${PAYU_BASE_PATH}/orders`, 'createPayment', body, req.idempotencyKey ?? payuKey(req));
    const p = PAYU_ORDER_RESP.safeParse(json);
    if (!p.success || !p.data.redirectUri) throw this.invalid('createPayment');
    return { redirectUrl: p.data.redirectUri, providerRef: p.data.orderId };
  }

  async status(providerRef: string): Promise<PaymentStatus> {
    if (!/^[A-Za-z0-9_-]+$/.test(providerRef)) throw new Error('niepoprawny providerRef');
    const json = await this.call('GET', `${PAYU_BASE_PATH}/orders/${providerRef}`, 'status');
    const p = PAYU_ORDER_GET.safeParse(json);
    if (!p.success) throw this.invalid('status');
    const raw = p.data.status ?? 'NEW';
    return { providerRef, state: mapPayuState(raw), raw };
  }

  async refund(providerRef: string, amountMinor: bigint, idempotencyKey?: string): Promise<RefundReceipt> {
    assertMode('out', this.mode, this.o.gates);
    if (this.mode !== 'execute') throw new Error('refund wymaga trybu execute');
    if (amountMinor <= 0n) throw new Error('kwota musi byc dodatnia');
    if (!/^[A-Za-z0-9_-]+$/.test(providerRef)) throw new Error('niepoprawny providerRef');
    const body = JSON.stringify({ description: 'zwrot z ACOS (korekta platnosci)', amount: toMajorUnits(amountMinor) });
    const json = await this.call(
      'POST',
      `${PAYU_BASE_PATH}/orders/${providerRef}/refunds`,
      'refund',
      body,
      idempotencyKey ?? sha(`payu-refund|${providerRef}|${amountMinor.toString()}`),
    );
    const p = PAYU_REFUND_RESP.safeParse(json);
    if (!p.success) throw this.invalid('refund');
    const amount = p.data.refund.amount ? bigintFromString(p.data.refund.amount) : amountMinor;
    return { refundId: p.data.refund.refundId, status: p.data.refund.status ?? 'PENDING', amountMinor: amount };
  }
}

function mapPayuState(status: string): PaymentState {
  const s = status.toUpperCase();
  if (s === 'COMPLETED') return 'paid';
  if (s === 'CANCELED' || s === 'CANCELLED') return 'unpaid';
  if (s === 'EXPIRED' || s === 'TIMEOUT') return 'expired';
  if (s === 'ERROR' || s === 'REJECTED' || s === 'ERROR_TEXT') return 'unpaid';
  // NEW, PENDING, WAITING_FOR_CONFIRMATION itd.
  return 'open';
}

// ==================== Atrapy (bez sieci) ====================

/** Atrapa Przelewy24 w pamieci; idempotentna po kluczu, pilnuje limitu zwrotow. */
export class FakePrzelewy24Connector implements Connector, PaymentsPort {
  readonly name = 'przelewy24';
  readonly direction = 'out' as const;
  readonly mode = 'draft' as const;
  readonly payments = new Map<string, { req: CreatePaymentRequest; refunded: bigint }>();
  private readonly byKey = new Map<string, PaymentReceipt>();
  private seq = 0;

  async createPayment(req: CreatePaymentRequest): Promise<PaymentReceipt> {
    const k = req.idempotencyKey ?? p24Key(req);
    const hit = this.byKey.get(k);
    if (hit) return hit;
    const providerRef = `p24_fake_${++this.seq}`;
    const r = { redirectUrl: `https://secure.przelewy24.pl/trnRequest/fake-${providerRef}`, providerRef };
    this.byKey.set(k, r);
    this.payments.set(providerRef, { req, refunded: 0n });
    return r;
  }

  async refund(providerRef: string, amountMinor: bigint): Promise<RefundReceipt> {
    const p = this.payments.get(providerRef);
    if (!p) throw new Error('nieznany providerRef');
    if (p.refunded + amountMinor > p.req.amountMinor) throw new Error('zwrot ponad kwote platnosci');
    p.refunded += amountMinor;
    return { refundId: `p24_refund_${++this.seq}`, status: 'succeeded', amountMinor };
  }

  async status(providerRef: string): Promise<PaymentStatus> {
    if (!this.payments.has(providerRef)) throw new Error('nieznany providerRef');
    return { providerRef, state: 'open', raw: 'NEW' };
  }
}

/** Atrapa PayU w pamieci; idempotentna po kluczu, pilnuje limitu zwrotow. */
export class FakePayuConnector implements Connector, PaymentsPort {
  readonly name = 'payu';
  readonly direction = 'out' as const;
  readonly mode = 'draft' as const;
  readonly payments = new Map<string, { req: CreatePaymentRequest; refunded: bigint }>();
  private readonly byKey = new Map<string, PaymentReceipt>();
  private seq = 0;

  async createPayment(req: CreatePaymentRequest): Promise<PaymentReceipt> {
    const k = req.idempotencyKey ?? payuKey(req);
    const hit = this.byKey.get(k);
    if (hit) return hit;
    const providerRef = `payu_fake_${++this.seq}`;
    const r = { redirectUrl: `https://merch-prod.snd.payu.com/redirect/${providerRef}`, providerRef };
    this.byKey.set(k, r);
    this.payments.set(providerRef, { req, refunded: 0n });
    return r;
  }

  async refund(providerRef: string, amountMinor: bigint): Promise<RefundReceipt> {
    const p = this.payments.get(providerRef);
    if (!p) throw new Error('nieznany providerRef');
    if (p.refunded + amountMinor > p.req.amountMinor) throw new Error('zwrot ponad kwote platnosci');
    p.refunded += amountMinor;
    return { refundId: `payu_refund_${++this.seq}`, status: 'COMPLETED', amountMinor };
  }

  async status(providerRef: string): Promise<PaymentStatus> {
    if (!this.payments.has(providerRef)) throw new Error('nieznany providerRef');
    return { providerRef, state: 'open', raw: 'NEW' };
  }
}
