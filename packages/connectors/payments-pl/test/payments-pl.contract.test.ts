import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ConnectorApiError, ModeViolationError, type HttpRequest, type HttpResponse, type HttpTransport } from '@acos/connector-sdk';
import {
  API_VERSION,
  FakePayuConnector,
  FakePrzelewy24Connector,
  PayuConnector,
  Przelewy24Connector,
  connectorManifest,
  parsePayuEvent,
  parsePrzelewy24Event,
  type CreatePaymentRequest,
} from '../src/index.js';
// Relatywny import: core nie jest pakietem workspace (uwaga dla Z1 w docs/connectors/payments-pl.md).
import { PayuVerifier } from '../../../../apps/core/src/webhooks/inbound/verifiers/payu.js';
import { Przelewy24Verifier } from '../../../../apps/core/src/webhooks/inbound/verifiers/przelewy24.js';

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

const P24_API_KEY = 'p24_key_FAKE';
const P24_CRC = 'p24_crc_FAKE';
const PAYU_CLIENT_SECRET = 'payu_secret_FAKE';
const PAYU_SECOND_KEY = 'payu_second_key_FAKE';
const secrets = {
  get: async (name: string) => {
    if (name === 'przelewy24:api_key') return Buffer.from(P24_API_KEY);
    if (name === 'przelewy24:crc') return Buffer.from(P24_CRC);
    if (name === 'payu:client_secret') return Buffer.from(PAYU_CLIENT_SECRET);
    return Buffer.from('');
  },
};

const sleeps: number[] = [];
const sleep = async (ms: number): Promise<void> => {
  sleeps.push(ms);
};
const p24 = (t: HttpTransport): Przelewy24Connector =>
  new Przelewy24Connector({
    transport: t,
    secrets,
    merchantId: 123456,
    posId: 123456,
    redirectBase: 'https://secure.przelewy24.pl',
    mode: 'execute',
    gates: { executeAllowed: true },
    correlationId: () => 'c1',
    sleep,
  });
const payu = (t: HttpTransport): PayuConnector =>
  new PayuConnector({
    transport: t,
    secrets,
    posId: '123456',
    notifyUrl: 'https://example.com/wh',
    defaultCustomerIp: '127.0.0.1',
    mode: 'execute',
    gates: { executeAllowed: true },
    correlationId: () => 'c1',
    sleep,
  });

const req: CreatePaymentRequest = {
  reference: 'INV-1',
  amountMinor: 12300n,
  currency: 'PLN',
  description: 'Faktura INV-1',
  successUrl: 'https://example.com/ok',
  cancelUrl: 'https://example.com/no',
  email: 'buyer@example.com',
};

describe('payments-pl (kontrakt na fixture\'ach, bez sieci)', () => {
  it('manifest: out, flaga, wersja API przypieta', () => {
    expect(connectorManifest.direction).toBe('out');
    expect(connectorManifest.flag).toBe('ACOS_PAYMENTS_PL_ENABLED');
    expect(connectorManifest.apiVersion).toBe(API_VERSION);
  });

  // ---------------- Przelewy24 ----------------

  it('P24 draft domyslnie: zapisy zablokowane, brak wywolan sieci', async () => {
    const t = new Scripted([]);
    const c = new Przelewy24Connector({ transport: t, secrets, merchantId: 1 });
    expect(c.mode).toBe('draft');
    await expect(c.createPayment(req)).rejects.toThrow(/execute/);
    await expect(c.refund('x', 1n)).rejects.toThrow();
    expect(t.calls).toHaveLength(0);
  });

  it('P24 execute bez bramki executeAllowed: odmowa w konstruktorze', () => {
    expect(() => new Przelewy24Connector({ transport: new Scripted([]), secrets, merchantId: 1, mode: 'execute' })).toThrow(ModeViolationError);
  });

  it('P24 createPayment: sukces, naglowki x-api-key, ciało, brak sekretu w wywolaniu', async () => {
    const t = new Scripted([res(200, fx.p24_register_ok)]);
    const r = await p24(t).createPayment(req);
    expect(r.providerRef).toMatch(/^[0-9a-f]{64}$/);
    expect(r.redirectUrl).toBe('https://secure.przelewy24.pl/trnRequest/tok_abc123');
    const call = t.calls[0]!;
    expect(call.path).toBe('/api/v1/transaction/register');
    expect(call.headers?.['x-api-key']).toBe(P24_API_KEY);
    expect(call.headers?.['content-type']).toBe('application/json');
    expect(call.headers?.['idempotency-key']).toMatch(/^[0-9a-f]{64}$/);
    expect(call.body).toContain('"amount":"123.00"');
    expect(call.body).toContain('"currency":"PLN"');
    expect(call.body).not.toContain(P24_API_KEY);
    expect(call.body).not.toContain(P24_CRC);
  });

  it('P24 idempotencja: to samo wywolanie dwa razy daje ten sam klucz', async () => {
    const t = new Scripted([res(200, fx.p24_register_ok), res(200, fx.p24_register_ok)]);
    const c = p24(t);
    await c.createPayment(req);
    await c.createPayment(req);
    expect(t.calls[0]!.headers?.['idempotency-key']).toBe(t.calls[1]!.headers?.['idempotency-key']);
    const other = new Scripted([res(200, fx.p24_register_ok)]);
    await p24(other).createPayment({ ...req, amountMinor: 1n });
    expect(other.calls[0]!.headers?.['idempotency-key']).not.toBe(t.calls[0]!.headers?.['idempotency-key']);
  });

  it('P24 4xx mapowane przez mapHttpError, bez retry', async () => {
    for (const [status, code] of [
      [400, 'VALIDATION_FAILED'],
      [401, 'UNAUTHENTICATED'],
      [403, 'FORBIDDEN'],
      [404, 'NOT_FOUND'],
    ] as const) {
      const t = new Scripted([res(status, fx.p24_error)]);
      const e = await p24(t).createPayment(req).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(ConnectorApiError);
      expect((e as ConnectorApiError).actionable.code).toBe(code);
      expect(t.calls).toHaveLength(1);
    }
  });

  it('P24 429 z Retry-After: ponowienie po zadanym czasie, potem sukces', async () => {
    sleeps.length = 0;
    const t = new Scripted([res(429, fx.p24_error, { 'retry-after': '2' }), res(200, fx.p24_register_ok)]);
    const r = await p24(t).createPayment(req);
    expect(r.providerRef).toMatch(/^[0-9a-f]{64}$/);
    expect(t.calls).toHaveLength(2);
    expect(sleeps).toEqual([2000]);
    expect(t.calls[1]!.headers?.['idempotency-key']).toBe(t.calls[0]!.headers?.['idempotency-key']);
  });

  it('P24 5xx: retry do 3 prob, potem UNAVAILABLE', async () => {
    const t = new Scripted([res(503, {}), res(503, {}), res(503, {})]);
    const e = await p24(t).createPayment(req).catch((x: unknown) => x);
    expect((e as ConnectorApiError).actionable.code).toBe('UNAVAILABLE');
    expect(t.calls).toHaveLength(3);
  });

  it('P24 odpowiedzi niezgodna ze schematem to blad', async () => {
    const e = await p24(new Scripted([res(200, { status: 'x' })])).createPayment(req).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ConnectorApiError);
  });

  it('P24 status: open i paid', async () => {
    const t = new Scripted([res(200, fx.p24_status_new), res(200, fx.p24_status_verified)]);
    const c = p24(t);
    expect((await c.status('abc')).state).toBe('open');
    const paid = await c.status('abc');
    expect(paid.state).toBe('paid');
    expect(t.calls[0]!.method).toBe('GET');
    await expect(c.status('../x')).rejects.toThrow(/niepoprawny/);
  });

  it('P24 refund: brak operacji u dostawcy (uczciwa odmowa)', async () => {
    await expect(p24(new Scripted([])).refund('abc', 1000n)).rejects.toThrow(/panel/);
  });

  it('P24 webhook: podpis urlStatus z K2 + parsePrzelewy24Event', () => {
    const data = {
      merchantId: 123456,
      posId: 123456,
      sessionId: 'sess_1',
      amount: '123.00',
      originAmount: '123.00',
      currency: 'PLN',
      orderId: 'ord_1',
      methodId: 1,
      statement: 'Faktura INV-1',
      crc: P24_CRC,
    };
    const sign = createHash('sha384').update(JSON.stringify(data)).digest('hex');
    const body = Buffer.from(JSON.stringify({ ...data, sign }));
    const v = new Przelewy24Verifier(P24_CRC).verify({}, body, new Date());
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.eventId).toBe('sess_1:ord_1');
    const ev = parsePrzelewy24Event(body);
    expect(ev).toMatchObject({ sessionId: 'sess_1', orderId: 'ord_1' });
    const bad = new Przelewy24Verifier(P24_CRC).verify({}, Buffer.from(JSON.stringify({ ...data, sign: '00' })), new Date());
    expect(bad.ok).toBe(false);
    expect(parsePrzelewy24Event(Buffer.from('nie json'))).toBeNull();
  });

  // ---------------- PayU ----------------

  it('PayU draft domyslnie: zapisy zablokowane, brak wywolan sieci', async () => {
    const t = new Scripted([]);
    const c = new PayuConnector({ transport: t, secrets, posId: '1', notifyUrl: 'https://example.com/wh', defaultCustomerIp: '127.0.0.1' });
    expect(c.mode).toBe('draft');
    await expect(c.createPayment(req)).rejects.toThrow(/execute/);
    await expect(c.refund('x', 1n)).rejects.toThrow(/execute/);
    expect(t.calls).toHaveLength(0);
  });

  it('PayU execute bez bramki executeAllowed: odmowa w konstruktorze', () => {
    expect(() => new PayuConnector({ transport: new Scripted([]), secrets, posId: '1', notifyUrl: 'https://example.com/wh', mode: 'execute' })).toThrow(ModeViolationError);
  });

  it('PayU createPayment: OAuth2 + order, brak sekretu w body, redirectUri', async () => {
    const t = new Scripted([res(200, fx.payu_token), res(200, fx.payu_order_ok)]);
    const r = await payu(t).createPayment(req);
    expect(r.providerRef).toBe('o_123');
    expect(r.redirectUrl).toBe('https://merch-prod.snd.payu.com/redirect/o_123');
    const order = t.calls[1]!;
    expect(order.path).toBe('/api/v2_1/orders');
    expect(order.headers?.['authorization']).toBe('Bearer atk_abc');
    expect(order.body).toContain('"totalAmount":"123.00"');
    expect(order.body).toContain('"notifyUrl":"https://example.com/wh"');
    expect(order.body).not.toContain(PAYU_CLIENT_SECRET);
  });

  it('PayU 429 z Retry-After: ponowienie, potem sukces', async () => {
    sleeps.length = 0;
    const t = new Scripted([res(200, fx.payu_token), res(429, fx.payu_error, { 'retry-after': '1' }), res(200, fx.payu_order_ok)]);
    const r = await payu(t).createPayment(req);
    expect(r.providerRef).toBe('o_123');
    expect(sleeps).toEqual([1000]);
  });

  it('PayU 5xx: retry do 3 prob, potem UNAVAILABLE', async () => {
    const t = new Scripted([res(200, fx.payu_token), res(503, {}), res(503, {}), res(503, {})]);
    const e = await payu(t).createPayment(req).catch((x: unknown) => x);
    expect((e as ConnectorApiError).actionable.code).toBe('UNAVAILABLE');
  });

  it('PayU status: open i paid', async () => {
    const t = new Scripted([res(200, fx.payu_token), res(200, fx.payu_order_get_new), res(200, fx.payu_order_get_paid)]);
    const c = payu(t);
    expect((await c.status('o_1')).state).toBe('open');
    expect((await c.status('o_1')).state).toBe('paid');
  });

  it('PayU refund: tworzy refund z kwota i kluczem', async () => {
    const t = new Scripted([res(200, fx.payu_token), res(200, fx.payu_refund_ok)]);
    const r = await payu(t).refund('o_1', 12300n);
    expect(r).toMatchObject({ refundId: 'rf_1', status: 'COMPLETED', amountMinor: 12300n });
    const call = t.calls[1]!;
    expect(call.path).toBe('/api/v2_1/orders/o_1/refunds');
    expect(call.body).toContain('"amount":"123.00"');
    expect(call.headers?.['idempotency-key']).toMatch(/^[0-9a-f]{64}$/);
  });

  it('PayU refund: walidacja wejscia', async () => {
    const c = payu(new Scripted([]));
    await expect(c.refund('o_1', 0n)).rejects.toThrow(/dodatnia/);
    await expect(c.refund('zly id', 1n)).rejects.toThrow(/niepoprawny/);
  });

  it('PayU webhook: OpenPayU-Signature z K2 + parsePayuEvent', () => {
    const body = Buffer.from(JSON.stringify({ order: { orderId: 'o_1', status: 'COMPLETED', extOrderId: 'INV-1' } }));
    const sig = createHash('sha256').update(body).update(PAYU_SECOND_KEY).digest('hex');
    const v = new PayuVerifier(PAYU_SECOND_KEY).verify({ 'openpayu-signature': `sender=checkout;signature=${sig};algorithm=SHA-256;content=DOCUMENT` }, body, new Date());
    expect(v.ok).toBe(true);
    const ev = parsePayuEvent(body);
    expect(ev).toMatchObject({ providerRef: 'o_1', reference: 'INV-1', raw: 'COMPLETED' });
    const bad = new PayuVerifier(PAYU_SECOND_KEY).verify({ 'openpayu-signature': `sender=checkout;signature=00;algorithm=SHA-256;content=DOCUMENT` }, body, new Date());
    expect(bad.ok).toBe(false);
    expect(parsePayuEvent(Buffer.from('nie json'))).toBeNull();
  });

  // ---------------- Atrapy ----------------

  it('atrapy: idempotentne i pilnuja kwoty zwrotu', async () => {
    const p = new FakePrzelewy24Connector();
    const a = await p.createPayment(req);
    expect(await p.createPayment(req)).toEqual(a);
    expect(p.payments.size).toBe(1);
    await p.refund(a.providerRef, 12300n);
    await expect(p.refund(a.providerRef, 1n)).rejects.toThrow(/ponad/);

    const u = new FakePayuConnector();
    const b = await u.createPayment(req);
    expect(await u.createPayment(req)).toEqual(b);
    await u.refund(b.providerRef, 5000n);
    await expect(u.refund(b.providerRef, 10000n)).rejects.toThrow(/ponad/);
  });
});
