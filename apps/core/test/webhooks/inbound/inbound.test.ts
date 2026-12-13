import { createHash, createHmac } from 'node:crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  HmacVerifier, InboundWebhookRegistry, InMemoryDedupStore, PayuVerifier, Przelewy24Verifier, StripeVerifier,
  githubVerifier, registerInboundWebhook, registerInboundWebhookRoutes, isInboundWebhooksEnabled,
} from '../../../src/webhooks/inbound/index.js';

const NOW = new Date('2026-12-12T10:00:00Z');
const hex = (a: string, k: string, d: string | Buffer) => createHmac(a, k).update(d).digest('hex');

describe('weryfikatory podpisu', () => {
  const body = Buffer.from('{"id":"evt_1","type":"x"}');
  it('HMAC generyczny: ok, zły podpis, brak podpisu', () => {
    const v = new HmacVerifier({ secret: 's', signatureHeader: 'x-sig' });
    expect(v.verify({ 'x-sig': hex('sha256', 's', body) }, body, NOW).ok).toBe(true);
    expect(v.verify({ 'X-Sig': hex('sha256', 's', body) }, body, NOW).ok).toBe(true);
    expect(v.verify({ 'x-sig': hex('sha256', 'zly', body) }, body, NOW)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(v.verify({}, body, NOW)).toEqual({ ok: false, reason: 'missing_signature' });
  });
  it('GitHub-style: prefiks sha256= i id dostawy', () => {
    const r = githubVerifier('s').verify({ 'x-hub-signature-256': `sha256=${hex('sha256', 's', body)}`, 'x-github-delivery': 'd-1', 'x-github-event': 'push' }, body, NOW);
    expect(r).toMatchObject({ ok: true, eventId: 'd-1', eventType: 'push' });
    expect(githubVerifier('s').verify({ 'x-hub-signature-256': hex('sha256', 's', body) }, body, NOW)).toEqual({ ok: false, reason: 'malformed_signature' });
  });
  it('Stripe: ok, tolerancja 5 min, zmieniony body', () => {
    const t = Math.floor(NOW.getTime() / 1000);
    const sig = (ts: number) => `t=${ts},v1=${hex('sha256', 'whsec', `${ts}.${body.toString()}`)}`;
    const v = new StripeVerifier('whsec');
    expect(v.verify({ 'stripe-signature': sig(t) }, body, NOW).ok).toBe(true);
    expect(v.verify({ 'stripe-signature': sig(t - 400) }, body, NOW)).toEqual({ ok: false, reason: 'timestamp_out_of_tolerance' });
    expect(v.verify({ 'stripe-signature': sig(t) }, Buffer.from('{"id":"x"}'), NOW)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(v.verify({ 'stripe-signature': 'garbage' }, body, NOW)).toEqual({ ok: false, reason: 'malformed_signature' });
  });
  it('PayU: SHA-256 ok, MD5 domyślnie odrzucone', () => {
    const sha = createHash('sha256').update(body).update('k2').digest('hex');
    const md5 = createHash('md5').update(body).update('k2').digest('hex');
    const v = new PayuVerifier('k2');
    expect(v.verify({ 'openpayu-signature': `sender=checkout;signature=${sha};algorithm=SHA-256;content=DOCUMENT` }, body, NOW).ok).toBe(true);
    expect(v.verify({ 'openpayu-signature': `signature=${md5};algorithm=MD5` }, body, NOW)).toEqual({ ok: false, reason: 'unsupported_algorithm' });
    expect(new PayuVerifier('k2', true).verify({ 'openpayu-signature': `signature=${md5};algorithm=MD5` }, body, NOW).ok).toBe(true);
  });
  it('Przelewy24: podpis SHA-384 w ciele, błędny JSON', () => {
    const f = { merchantId: 1, posId: 1, sessionId: 's1', amount: 100, originAmount: 100, currency: 'PLN', orderId: 7, methodId: 3, statement: 'st' };
    const sign = createHash('sha384').update(JSON.stringify({ ...f, crc: 'crc' })).digest('hex');
    const v = new Przelewy24Verifier('crc');
    expect(v.verify({}, Buffer.from(JSON.stringify({ ...f, sign })), NOW).ok).toBe(true);
    expect(v.verify({}, Buffer.from(JSON.stringify({ ...f, sign: 'zly' })), NOW)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(v.verify({}, Buffer.from('nie json'), NOW)).toEqual({ ok: false, reason: 'malformed_body' });
  });
});

describe('trasa przychodząca', () => {
  function setup(opts: { failEnqueue?: boolean; enabled?: boolean } = {}) {
    const registry = new InboundWebhookRegistry();
    const enq: { subject: string; env: Record<string, unknown> }[] = [];
    const handled: string[] = [];
    registerInboundWebhook(registry, 'test', new HmacVerifier({ secret: 's', signatureHeader: 'x-sig', eventIdHeader: 'x-id' }), async (e) => { handled.push(e.eventId); }, 'evt.webhook.test');
    const app = Fastify();
    registerInboundWebhookRoutes(app, opts.enabled === false ? undefined : {
      registry, maxBodyBytes: 1024,
      handlerDeps: {
        dedup: new InMemoryDedupStore(), now: () => NOW,
        enqueue: async (subject, env) => { if (opts.failEnqueue) throw new Error('db'); enq.push({ subject, env }); },
      },
    });
    return { app, enq, handled };
  }
  const post = (app: ReturnType<typeof Fastify>, body: string, headers: Record<string, string>, url = '/api/v1/webhooks-in/test') =>
    app.inject({ method: 'POST', url, payload: body, headers: { 'content-type': 'application/json', ...headers } });

  it('poprawny podpis: 200, zapis do outboxa z surowym ciałem, untrusted', async () => {
    const { app, enq, handled } = setup();
    const body = '{"a": 1,  "b":2}';
    const r = await post(app, body, { 'x-sig': hex('sha256', 's', body), 'x-id': 'e1' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true, duplicate: false });
    expect(enq).toHaveLength(1);
    expect(Buffer.from(enq[0]!.env['bodyBase64'] as string, 'base64').toString()).toBe(body);
    expect(enq[0]!.env['taint']).toBe('untrusted');
    expect(handled).toEqual(['e1']);
  });
  it('duplikat event_id: 200 bez drugiego zapisu', async () => {
    const { app, enq } = setup();
    const h = { 'x-sig': hex('sha256', 's', 'x'), 'x-id': 'e1' };
    await post(app, 'x', h);
    const r = await post(app, 'x', h);
    expect(r.json()).toEqual({ ok: true, duplicate: true });
    expect(enq).toHaveLength(1);
  });
  it('zły podpis 401, nieznana trasa 400, za duże ciało 413 (nic nie zapisane)', async () => {
    const { app, enq } = setup();
    expect((await post(app, 'x', { 'x-sig': 'aa' })).statusCode).toBe(401);
    expect((await post(app, 'x', { 'x-sig': hex('sha256', 's', 'x') }, '/api/v1/webhooks-in/nieznana')).statusCode).toBe(400);
    expect((await post(app, 'x'.repeat(2000), { 'x-sig': 'aa' })).statusCode).toBe(413);
    expect(enq).toHaveLength(0);
  });
  it('awaria outboxa: 503 i zwolnienie dedup, ponowna dostawa nie jest duplikatem', async () => {
    const registry = new InboundWebhookRegistry();
    registry.register({ route: 'r', verifier: new HmacVerifier({ secret: 's', signatureHeader: 'x-sig', eventIdHeader: 'x-id' }), subject: 'evt.r' });
    let fail = true;
    const app = Fastify();
    registerInboundWebhookRoutes(app, { registry, handlerDeps: { dedup: new InMemoryDedupStore(), now: () => NOW, enqueue: async () => { if (fail) throw new Error('db'); } } });
    const h = { 'x-sig': hex('sha256', 's', 'x'), 'x-id': 'e9' };
    expect((await post(app, 'x', h, '/api/v1/webhooks-in/r')).statusCode).toBe(503);
    fail = false;
    expect((await post(app, 'x', h, '/api/v1/webhooks-in/r')).json()).toEqual({ ok: true, duplicate: false });
  });
  it('moduł wyłączony: 404, flaga tylko dla "1"', async () => {
    const { app } = setup({ enabled: false });
    expect((await post(app, 'x', {})).statusCode).toBe(404);
    expect(isInboundWebhooksEnabled({ ACOS_WEBHOOKS_IN_ENABLED: '1' })).toBe(true);
    expect(isInboundWebhooksEnabled({ ACOS_WEBHOOKS_IN_ENABLED: 'true' })).toBe(false);
    expect(isInboundWebhooksEnabled({})).toBe(false);
  });
  it('duplikat trasy odrzucony', () => {
    const r = new InboundWebhookRegistry();
    const v = new HmacVerifier({ secret: 's', signatureHeader: 'h' });
    r.register({ route: 'a', verifier: v, subject: 's' });
    expect(() => r.register({ route: 'a', verifier: v, subject: 's' })).toThrow();
  });
});
