import { createServer } from 'node:net';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { createEslClient } from '../../src/channels/telephony/adapters/freeswitch-esl.js';
import { registerChannelTelephonyRoutes } from '../../src/channels/telephony/routes.js';
import { isPrivateHost, signWebhook } from '../../src/channels/telephony/security.js';

const D0 = new Date('2026-12-04T10:00:00Z');
const KEY = ['t02', 'hmac', String(D0.getTime())].join('-');

function mk(clock: FakeClock, opts: { sinkFail?: boolean; trustProxy?: boolean; max?: number } = {}) {
  const calls: unknown[] = [];
  const sms: unknown[] = [];
  const app = Fastify({ trustProxy: opts.trustProxy ?? false });
  let fail = opts.sinkFail ?? false;
  registerChannelTelephonyRoutes(app, {
    dispatcher: {} as never,
    registry: {} as never,
    sink: {
      call: async (e: unknown) => {
        if (fail) throw new Error('sink_down');
        calls.push(e);
      },
      smsStatus: async (s: unknown) => void sms.push(s),
    } as never,
    optOuts: {} as never,
    resolver: {} as never,
    callParsers: new Map([['sip-x', { parseCallEvent: (p: unknown) => p as never }]]),
    smsParsers: new Map([['sms-h', { callbackAuth: 'hmac' as const, callbackAckBody: 'ACK', parseSmsCallback: () => ({ status: { messageId: 'm' } as never }) }]]),
    webhookSecret: () => KEY,
    authenticate: async () => undefined,
    clock,
    ...(opts.max ? { rateLimit: { max: opts.max, windowMs: 60_000 } } : {}),
  } as never);
  return { app, calls, sms, heal: () => (fail = false) };
}
const signed = (body: string, clock: FakeClock) => {
  const ts = String(Math.floor(clock.nowMs() / 1000));
  return { 'content-type': 'application/json', 'x-acos-timestamp': ts, 'x-acos-signature': signWebhook(KEY, ts, body) };
};

describe('T-02: dedup webhookow HMAC', () => {
  it('SIP: powtorzone zdarzenie = 200 duplicate, sink raz', async () => {
    const clock = new FakeClock(D0);
    const { app, calls } = mk(clock);
    const body = JSON.stringify({ id: 1 });
    const h = signed(body, clock);
    expect((await app.inject({ method: 'POST', url: '/v1/channels/sip/events/sip-x', headers: h, payload: body })).statusCode).toBe(202);
    const r2 = await app.inject({ method: 'POST', url: '/v1/channels/sip/events/sip-x', headers: h, payload: body });
    expect(r2.statusCode).toBe(200);
    expect(r2.json()).toEqual({ ok: true, duplicate: true });
    expect(calls).toHaveLength(1);
  });
  it('SIP: blad sinka zwalnia id, ponowienie przechodzi', async () => {
    const clock = new FakeClock(D0);
    const { app, calls, heal } = mk(clock, { sinkFail: true });
    const body = JSON.stringify({ id: 2 });
    const h = signed(body, clock);
    expect((await app.inject({ method: 'POST', url: '/v1/channels/sip/events/sip-x', headers: h, payload: body })).statusCode).toBe(500);
    heal();
    expect((await app.inject({ method: 'POST', url: '/v1/channels/sip/events/sip-x', headers: h, payload: body })).statusCode).toBe(202);
    expect(calls).toHaveLength(1);
  });
  it('SMS HMAC: duplikat odrzucony, sink raz', async () => {
    const clock = new FakeClock(D0);
    const { app, sms } = mk(clock);
    const body = JSON.stringify({ a: 1 });
    const h = signed(body, clock);
    const u = '/v1/channels/sms/callback/sms-h';
    expect((await app.inject({ method: 'POST', url: u, headers: h, payload: body })).statusCode).toBe(200);
    const r2 = await app.inject({ method: 'POST', url: u, headers: h, payload: body });
    // Fala 45: duplikat dostaje ACK dostawcy (inaczej Jasmin ponawia), sink wolany raz.
    expect(r2.statusCode).toBe(200);
    expect(r2.body).toBe('ACK');
    expect(sms).toHaveLength(1);
  });
  it('nieuwierzytelnione zadanie nie zapisuje id (zly podpis = 401, potem poprawny przechodzi)', async () => {
    const clock = new FakeClock(D0);
    const { app } = mk(clock);
    const body = JSON.stringify({ id: 3 });
    const good = signed(body, clock);
    const bad = { ...good, 'x-acos-signature': 'a'.repeat(64) };
    expect((await app.inject({ method: 'POST', url: '/v1/channels/sip/events/sip-x', headers: bad, payload: body })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/channels/sip/events/sip-x', headers: good, payload: body })).statusCode).toBe(202);
  });
});

describe('T-02: klucz limitera webhookow = req.ip (X-Forwarded-For tylko z trustProxy)', () => {
  const hit = (app: ReturnType<typeof Fastify>, xff: string) =>
    app.inject({ method: 'POST', url: '/v1/channels/sip/events/sip-x', headers: { 'x-forwarded-for': xff, 'content-type': 'application/json' }, payload: '{}' });
  it('bez trustProxy rotacja XFF nie omija limitu', async () => {
    const { app } = mk(new FakeClock(D0), { max: 2 });
    expect((await hit(app, '1.1.1.1')).statusCode).toBe(401);
    expect((await hit(app, '2.2.2.2')).statusCode).toBe(401);
    expect((await hit(app, '3.3.3.3')).statusCode).toBe(429);
  });
  it('z trustProxy klienci za proxy maja osobne kubelki', async () => {
    const { app } = mk(new FakeClock(D0), { max: 2, trustProxy: true });
    for (const ip of ['1.1.1.1', '2.2.2.2', '3.3.3.3']) expect((await hit(app, ip)).statusCode).toBe(401);
  });
});

describe('T-02: ESL walidacja adresu przy connect', () => {
  it('guard blokuje polaczenie (esl_address_blocked), bez guardu dziala', async () => {
    const srv = createServer((s) => s.destroy());
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as { port: number }).port;
    const seen: string[] = [];
    const c = createEslClient({ host: 'localhost', port, password: 'x', timeoutMs: 500, assertAddress: (a) => { seen.push(a); throw new Error('no'); } });
    await expect(c.api('status')).rejects.toThrow('esl_address_blocked');
    expect(seen.length).toBe(1);
    srv.close();
  });
});

describe('T-02: dodatkowe zakresy nieroutowalne', () => {
  it.each(['fec0::1', '192.0.0.8', '198.18.0.1', '198.19.255.1', '224.0.0.1', '240.0.0.1'])('%s prywatny', (h) => expect(isPrivateHost(h)).toBe(true));
  it.each(['8.8.8.8', '198.20.0.1', '192.0.2.1'])('%s publiczny', (h) => expect(isPrivateHost(h)).toBe(false));
});
