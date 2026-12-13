import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  ConnectorApiError,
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
import { API_VERSION } from './manifest.js';

export { API_VERSION, connectorManifest } from './manifest.js';

export interface CreatePaymentRequest {
  /** Referencja wlasna (np. id faktury); trafia do client_reference_id. */
  reference: string;
  amountMinor: bigint;
  /** Kod ISO 4217, np. PLN. */
  currency: string;
  description: string;
  successUrl: string;
  cancelUrl: string;
  /** Opcjonalny wlasny klucz idempotencji; domyslnie wyliczany deterministycznie. */
  idempotencyKey?: string;
}

export interface PaymentReceipt {
  redirectUrl: string;
  providerRef: string;
}

export type PaymentState = 'open' | 'paid' | 'expired' | 'unpaid';

export interface PaymentStatus {
  providerRef: string;
  state: PaymentState;
  paymentIntent: string | null;
}

export interface RefundReceipt {
  refundId: string;
  status: string;
  amountMinor: bigint;
}

export interface PaymentsPort {
  createPayment(req: CreatePaymentRequest): Promise<PaymentReceipt>;
  refund(providerRef: string, amountMinor: bigint, idempotencyKey?: string): Promise<RefundReceipt>;
  status(providerRef: string): Promise<PaymentStatus>;
}

const SECRET_NAME = 'stripe:secret_key';
const sha = (s: string): string => createHash('sha256').update(s).digest('hex');

export function paymentKey(req: Pick<CreatePaymentRequest, 'reference' | 'amountMinor' | 'currency'>): string {
  return sha(`stripe|${req.reference}|${req.amountMinor.toString()}|${req.currency.toLowerCase()}`);
}

export function refundKey(providerRef: string, amountMinor: bigint): string {
  return sha(`stripe-refund|${providerRef}|${amountMinor.toString()}`);
}

function form(entries: Array<[string, string]>): string {
  return entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
}

const SessionResp = z.object({
  id: z.string().regex(/^cs_/),
  url: z.string().nullable().optional(),
  status: z.string().nullable().optional(),
  payment_status: z.string().nullable().optional(),
  payment_intent: z.string().nullable().optional(),
});
const RefundResp = z.object({ id: z.string().regex(/^re_/), status: z.string().nullable().optional(), amount: z.number().int() });

export interface StripeOptions {
  transport: HttpTransport;
  secrets: SecretStore;
  mode?: ConnectorMode;
  gates?: ModeGates;
  correlationId?: () => string;
  sleep?: (ms: number) => Promise<void>;
}

/** Konektor `out`: tryb draft nie wykonuje zapisow; execute wymaga bramki executeAllowed. */
export class StripeConnector implements Connector, PaymentsPort {
  readonly name = 'payments-stripe';
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  private seq = 0;
  constructor(private readonly o: StripeOptions) {
    this.mode = o.mode ?? 'draft';
    assertMode('out', this.mode, o.gates);
  }

  private cid(): string {
    return this.o.correlationId?.() ?? `stripe-${++this.seq}`;
  }

  private async call(
    method: 'GET' | 'POST',
    path: string,
    what: string,
    body?: string,
    idempotencyKey?: string,
  ): Promise<unknown> {
    const key = (await this.o.secrets.get(SECRET_NAME)).toString('utf8').trim();
    const cid = this.cid();
    const headers: Record<string, string> = {
      authorization: `Bearer ${key}`,
      'stripe-version': API_VERSION,
      accept: 'application/json',
    };
    if (body !== undefined) headers['content-type'] = 'application/x-www-form-urlencoded';
    if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
    const doCall = async (): Promise<HttpResponse> => {
      const res = await this.o.transport.request({ method, path, headers, ...(body !== undefined ? { body } : {}) });
      if (res.status < 200 || res.status >= 300) {
        throw new ConnectorApiError(mapHttpError('Stripe', res.status, res.headers, cid, what));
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
      throw new ConnectorApiError(mapHttpError('Stripe', 502, {}, cid, `${what}: odpowiedz nie jest JSON`));
    }
  }

  private invalid(what: string): ConnectorApiError {
    return new ConnectorApiError(mapHttpError('Stripe', 502, {}, this.cid(), `${what}: odpowiedz niezgodna ze schematem`));
  }

  async createPayment(req: CreatePaymentRequest): Promise<PaymentReceipt> {
    assertMode('out', this.mode, this.o.gates);
    if (this.mode !== 'execute') throw new Error('createPayment wymaga trybu execute');
    if (req.amountMinor <= 0n) throw new Error('kwota musi byc dodatnia');
    if (!/^[A-Za-z]{3}$/.test(req.currency)) throw new Error('niepoprawna waluta');
    const body = form([
      ['mode', 'payment'],
      ['success_url', req.successUrl],
      ['cancel_url', req.cancelUrl],
      ['client_reference_id', req.reference],
      ['line_items[0][quantity]', '1'],
      ['line_items[0][price_data][currency]', req.currency.toLowerCase()],
      ['line_items[0][price_data][unit_amount]', req.amountMinor.toString()],
      ['line_items[0][price_data][product_data][name]', req.description],
    ]);
    const json = await this.call('POST', '/v1/checkout/sessions', 'createPayment', body, req.idempotencyKey ?? paymentKey(req));
    const p = SessionResp.safeParse(json);
    if (!p.success || !p.data.url) throw this.invalid('createPayment');
    return { redirectUrl: p.data.url, providerRef: p.data.id };
  }

  async status(providerRef: string): Promise<PaymentStatus> {
    if (!/^cs_[A-Za-z0-9_]+$/.test(providerRef)) throw new Error('niepoprawny providerRef');
    const json = await this.call('GET', `/v1/checkout/sessions/${providerRef}`, 'status');
    const p = SessionResp.safeParse(json);
    if (!p.success) throw this.invalid('status');
    return { providerRef: p.data.id, state: mapState(p.data.status, p.data.payment_status), paymentIntent: p.data.payment_intent ?? null };
  }

  async refund(providerRef: string, amountMinor: bigint, idempotencyKey?: string): Promise<RefundReceipt> {
    assertMode('out', this.mode, this.o.gates);
    if (this.mode !== 'execute') throw new Error('refund wymaga trybu execute');
    if (amountMinor <= 0n) throw new Error('kwota musi byc dodatnia');
    let pi = providerRef;
    if (providerRef.startsWith('cs_')) {
      const st = await this.status(providerRef);
      if (!st.paymentIntent) throw new Error('sesja nie ma platnosci do zwrotu');
      pi = st.paymentIntent;
    }
    if (!/^pi_[A-Za-z0-9_]+$/.test(pi)) throw new Error('niepoprawny providerRef');
    const body = form([
      ['payment_intent', pi],
      ['amount', amountMinor.toString()],
    ]);
    const json = await this.call('POST', '/v1/refunds', 'refund', body, idempotencyKey ?? refundKey(providerRef, amountMinor));
    const p = RefundResp.safeParse(json);
    if (!p.success) throw this.invalid('refund');
    return { refundId: p.data.id, status: p.data.status ?? 'unknown', amountMinor: BigInt(p.data.amount) };
  }
}

function mapState(status: string | null | undefined, paymentStatus: string | null | undefined): PaymentState {
  if (paymentStatus === 'paid' || paymentStatus === 'no_payment_required') return 'paid';
  if (status === 'expired') return 'expired';
  if (status === 'open') return 'open';
  return 'unpaid';
}

/** Zdarzenie platnosci wyciagniete z JSON po weryfikacji podpisu (tylko id, typ, referencje). */
export interface StripePaymentEvent {
  eventId: string;
  type: string;
  providerRef: string | null;
  reference: string | null;
  outcome: 'paid' | 'expired' | 'failed' | 'refunded' | 'ignored';
}

const EventBody = z.object({
  id: z.string(),
  type: z.string(),
  data: z.object({ object: z.object({ id: z.string().optional(), client_reference_id: z.string().nullable().optional() }).passthrough() }),
});

/** Wywolywac WYLACZNIE po SignatureVerifier.verify() == ok. Zwraca null dla niepoprawnego ciala. */
export function parseStripeEvent(rawBody: Buffer): StripePaymentEvent | null {
  let json: unknown;
  try {
    json = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return null;
  }
  const p = EventBody.safeParse(json);
  if (!p.success) return null;
  const outcomes: Record<string, StripePaymentEvent['outcome']> = {
    'checkout.session.completed': 'paid',
    'checkout.session.async_payment_succeeded': 'paid',
    'checkout.session.expired': 'expired',
    'checkout.session.async_payment_failed': 'failed',
    'charge.refunded': 'refunded',
  };
  const o = p.data.data.object;
  return {
    eventId: p.data.id,
    type: p.data.type,
    providerRef: o.id ?? null,
    reference: o.client_reference_id ?? null,
    outcome: outcomes[p.data.type] ?? 'ignored',
  };
}

/** Atrapa w pamieci (bez sieci); idempotentna po kluczu. */
export class FakeStripeConnector implements Connector, PaymentsPort {
  readonly name = 'payments-stripe';
  readonly direction = 'out' as const;
  readonly mode = 'draft' as const;
  readonly payments = new Map<string, { req: CreatePaymentRequest; refunded: bigint }>();
  private readonly byKey = new Map<string, PaymentReceipt>();
  private seq = 0;

  async createPayment(req: CreatePaymentRequest): Promise<PaymentReceipt> {
    const k = req.idempotencyKey ?? paymentKey(req);
    const hit = this.byKey.get(k);
    if (hit) return hit;
    const providerRef = `cs_fake_${++this.seq}`;
    const r = { redirectUrl: `https://checkout.stripe.com/c/pay/${providerRef}`, providerRef };
    this.byKey.set(k, r);
    this.payments.set(providerRef, { req, refunded: 0n });
    return r;
  }

  async refund(providerRef: string, amountMinor: bigint): Promise<RefundReceipt> {
    const p = this.payments.get(providerRef);
    if (!p) throw new Error('nieznany providerRef');
    if (p.refunded + amountMinor > p.req.amountMinor) throw new Error('zwrot ponad kwote platnosci');
    p.refunded += amountMinor;
    return { refundId: `re_fake_${++this.seq}`, status: 'succeeded', amountMinor };
  }

  async status(providerRef: string): Promise<PaymentStatus> {
    if (!this.payments.has(providerRef)) throw new Error('nieznany providerRef');
    return { providerRef, state: 'open', paymentIntent: null };
  }
}
