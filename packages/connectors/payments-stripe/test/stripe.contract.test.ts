import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ConnectorApiError, ModeViolationError, type HttpRequest, type HttpResponse, type HttpTransport } from '@acos/connector-sdk';
import {
  API_VERSION,
  FakeStripeConnector,
  StripeConnector,
  connectorManifest,
  parseStripeEvent,
  type CreatePaymentRequest,
} from '../src/index.js';
// Relatywny import: core nie jest pakietem workspace (uwaga dla Z1 w docs/connectors/payments-stripe.md).
import { StripeVerifier } from '../../../../apps/core/src/webhooks/inbound/verifiers/stripe.js';

const fx = JSON.parse(readFileSync(new URL('./fixtures/responses.json', import.meta.url), 'utf8')) as Record<string, unknown>;
const res = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse => ({
  status,
  headers,
  body: JSON.stringify(body),
});

class Scripted implements HttpTransport {
  readonly calls: HttpRequest[] = [];
  constructor(private readonly queue: HttpResponse[]) {}
  async request(req: HttpRequest): Promise<HttpResponse> {
    this.calls.push(req);
    const r = this.queue.shift();
    if (!r) throw new Error('brak odpowiedzi w kolejce');
    return r;
  }
}

const SECRET = 'sk_test_FAKEKEY';
const secrets = { get: async () => Buffer.from(SECRET) };
const sleeps: number[] = [];
const sleep = async (ms: number): Promise<void> => {
  sleeps.push(ms);
};
const exec = (t: HttpTransport): StripeConnector =>
  new StripeConnector({ transport: t, secrets, mode: 'execute', gates: { executeAllowed: true }, correlationId: () => 'c1', sleep });
const req: CreatePaymentRequest = {
  reference: 'INV-1',
  amountMinor: 12300n,
  currency: 'PLN',
  description: 'Faktura INV-1',
  successUrl: 'https://example.com/ok',
  cancelUrl: 'https://example.com/no',
};

describe('payments-stripe (kontrakt na fixture\'ach, bez sieci)', () => {
  it('manifest: out, flaga, wersja API przypieta', () => {
    expect(connectorManifest.direction).toBe('out');
    expect(connectorManifest.flag).toBe('ACOS_PAYMENTS_STRIPE_ENABLED');
    expect(connectorManifest.apiVersion).toBe(API_VERSION);
  });

  it('draft domyslnie: zapisy zablokowane, brak wywolan sieci', async () => {
    const t = new Scripted([]);
    const c = new StripeConnector({ transport: t, secrets });
    expect(c.mode).toBe('draft');
    await expect(c.createPayment(req)).rejects.toThrow(/execute/);
    await expect(c.refund('pi_1', 1n)).rejects.toThrow(/execute/);
    expect(t.calls).toHaveLength(0);
  });

  it('execute bez bramki executeAllowed: odmowa w konstruktorze', () => {
    expect(() => new StripeConnector({ transport: new Scripted([]), secrets, mode: 'execute' })).toThrow(ModeViolationError);
  });

  it('createPayment: sukces, naglowki, ciało form, brak sekretu poza authorization', async () => {
    const t = new Scripted([res(200, fx.session_open)]);
    const r = await exec(t).createPayment(req);
    expect(r.providerRef).toMatch(/^cs_test_/);
    expect(r.redirectUrl).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    const call = t.calls[0]!;
    expect(call.path).toBe('/v1/checkout/sessions');
    expect(call.headers?.['stripe-version']).toBe(API_VERSION);
    expect(call.headers?.['content-type']).toBe('application/x-www-form-urlencoded');
    expect(call.headers?.['idempotency-key']).toMatch(/^[0-9a-f]{64}$/);
    expect(call.body).toContain('line_items%5B0%5D%5Bprice_data%5D%5Bunit_amount%5D=12300');
    expect(call.body).toContain('currency%5D=pln');
    expect(call.body).not.toContain(SECRET);
    expect(JSON.stringify(call.path)).not.toContain(SECRET);
  });

  it('idempotencja: to samo wywolanie dwa razy daje ten sam klucz', async () => {
    const t = new Scripted([res(200, fx.session_open), res(200, fx.session_open)]);
    const c = exec(t);
    await c.createPayment(req);
    await c.createPayment(req);
    expect(t.calls[0]!.headers?.['idempotency-key']).toBe(t.calls[1]!.headers?.['idempotency-key']);
    const other = new Scripted([res(200, fx.session_open)]);
    await exec(other).createPayment({ ...req, amountMinor: 1n });
    expect(other.calls[0]!.headers?.['idempotency-key']).not.toBe(t.calls[0]!.headers?.['idempotency-key']);
  });

  it('4xx mapowane przez mapHttpError, bez retry', async () => {
    for (const [status, code] of [[400, 'VALIDATION_FAILED'], [401, 'UNAUTHENTICATED'], [403, 'FORBIDDEN'], [404, 'NOT_FOUND']] as const) {
      const t = new Scripted([res(status, fx.error_invalid)]);
      const e = await exec(t).createPayment(req).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(ConnectorApiError);
      expect((e as ConnectorApiError).actionable.code).toBe(code);
      expect(t.calls).toHaveLength(1);
    }
  });

  it('429 z Retry-After: ponowienie po zadanym czasie, potem sukces', async () => {
    sleeps.length = 0;
    const t = new Scripted([res(429, fx.error_invalid, { 'retry-after': '2' }), res(200, fx.session_open)]);
    const r = await exec(t).createPayment(req);
    expect(r.providerRef).toMatch(/^cs_/);
    expect(t.calls).toHaveLength(2);
    expect(sleeps).toEqual([2000]);
    expect(t.calls[1]!.headers?.['idempotency-key']).toBe(t.calls[0]!.headers?.['idempotency-key']);
  });

  it('5xx: retry do 3 prob, potem UNAVAILABLE', async () => {
    const t = new Scripted([res(503, {}), res(503, {}), res(503, {})]);
    const e = await exec(t).createPayment(req).catch((x: unknown) => x);
    expect((e as ConnectorApiError).actionable.code).toBe('UNAVAILABLE');
    expect(t.calls).toHaveLength(3);
  });

  it('odpowiedz niezgodna ze schematem to blad, nie sukces', async () => {
    const e = await exec(new Scripted([res(200, { id: 'x' })])).createPayment(req).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ConnectorApiError);
  });

  it('status: open i paid', async () => {
    const id = (fx.session_open as { id: string }).id;
    const t = new Scripted([res(200, fx.session_open), res(200, fx.session_paid)]);
    const c = exec(t);
    expect((await c.status(id)).state).toBe('open');
    const paid = await c.status(id);
    expect(paid.state).toBe('paid');
    expect(paid.paymentIntent).toBe('pi_3MtwBwLkdIwHu7ix28a3tqPa');
    expect(t.calls[0]!.method).toBe('GET');
    await expect(c.status('../x')).rejects.toThrow(/niepoprawny/);
  });

  it('refund przez sesje: pobiera payment_intent, wysyla zwrot z kluczem', async () => {
    const id = (fx.session_open as { id: string }).id;
    const t = new Scripted([res(200, fx.session_paid), res(200, fx.refund_ok)]);
    const r = await exec(t).refund(id, 1000n);
    expect(r).toEqual({ refundId: 're_1Nispe2eZvKYlo2Cd31jOCgZ', status: 'succeeded', amountMinor: 1000n });
    const call = t.calls[1]!;
    expect(call.path).toBe('/v1/refunds');
    expect(call.body).toBe('payment_intent=pi_3MtwBwLkdIwHu7ix28a3tqPa&amount=1000');
    expect(call.headers?.['idempotency-key']).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refund: walidacja wejscia', async () => {
    const c = exec(new Scripted([]));
    await expect(c.refund('pi_1', 0n)).rejects.toThrow(/dodatnia/);
    await expect(c.refund('zly id', 1n)).rejects.toThrow(/niepoprawny/);
  });

  it('webhook: podpis Stripe z K2 + parseStripeEvent', () => {
    const whsec = 'whsec_FAKE';
    const body = Buffer.from(JSON.stringify(fx.event_completed));
    const t = Math.floor(Date.now() / 1000);
    const sig = createHmac('sha256', whsec).update(`${t}.${body.toString('utf8')}`).digest('hex');
    const v = new StripeVerifier(whsec).verify({ 'stripe-signature': `t=${t},v1=${sig}` }, body, new Date());
    expect(v.ok).toBe(true);
    const ev = parseStripeEvent(body);
    expect(ev).toMatchObject({ outcome: 'paid', reference: 'INV-1', eventId: 'evt_1NG8Du2eZvKYlo2CUI8iAcsN' });
    const bad = new StripeVerifier(whsec).verify({ 'stripe-signature': `t=${t},v1=${'0'.repeat(64)}` }, body, new Date());
    expect(bad.ok).toBe(false);
    expect(parseStripeEvent(Buffer.from('nie json'))).toBeNull();
  });

  it('atrapa: idempotentna i pilnuje kwoty zwrotu', async () => {
    const f = new FakeStripeConnector();
    const a = await f.createPayment(req);
    expect(await f.createPayment(req)).toEqual(a);
    expect(f.payments.size).toBe(1);
    await f.refund(a.providerRef, 12300n);
    await expect(f.refund(a.providerRef, 1n)).rejects.toThrow(/ponad/);
  });
});
