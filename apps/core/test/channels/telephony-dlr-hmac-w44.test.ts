import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { registerChannelTelephonyRoutes } from '../../src/channels/telephony/routes.js';
import { signDlrBody, signDlrToken } from '../../src/channels/telephony/security.js';

const D0 = new Date('2026-12-02T10:00:00Z');
const T0 = D0.getTime();
const SECRET = 'sekret-dlr';
const H = { 'content-type': 'application/x-www-form-urlencoded' };

function mk(requireSig: boolean) {
  const statuses: unknown[] = [];
  const app = Fastify();
  registerChannelTelephonyRoutes(app, {
    dispatcher: {} as never,
    registry: {} as never,
    sink: { smsStatus: async (s: unknown) => void statuses.push(s) } as never,
    optOuts: {} as never,
    resolver: {} as never,
    callParsers: new Map(),
    smsParsers: new Map([
      ['sms-x', { callbackAuth: 'url-token' as const, callbackAckBody: 'ACK', parseSmsCallback: () => ({ status: { messageId: 'm' } as never }) }],
    ]),
    webhookSecret: () => SECRET,
    authenticate: async () => undefined,
    clock: new FakeClock(D0),
    dlrRequireSignature: requireSig,
  });
  return { app, statuses };
}
const base = '/v1/channels/sms/callback/sms-x';
const tokenUrl = () => `${base}?t=${signDlrToken(SECRET, 'sms-x')}`;

describe('DLR podpis HMAC (w44)', () => {
  it('poprawny podpis bez tokenu = 200', async () => {
    const { app, statuses } = mk(false);
    const ts = String(T0);
    const r = await app.inject({ method: 'POST', url: base, headers: { ...H, 'x-acos-dlr-timestamp': ts, 'x-acos-dlr-signature': signDlrBody(SECRET, ts, 'id=1') }, payload: 'id=1' });
    expect(r.statusCode).toBe(200);
    expect(statuses).toHaveLength(1);
  });
  it('zly podpis = 401', async () => {
    const { app } = mk(false);
    const ts = String(T0);
    const r = await app.inject({ method: 'POST', url: base, headers: { ...H, 'x-acos-dlr-timestamp': ts, 'x-acos-dlr-signature': signDlrBody(SECRET, ts, 'id=2') }, payload: 'id=1' });
    expect(r.statusCode).toBe(401);
    const r2 = await app.inject({ method: 'POST', url: base, headers: { ...H, 'x-acos-dlr-timestamp': ts, 'x-acos-dlr-signature': 'zz' }, payload: 'id=1' });
    expect(r2.statusCode).toBe(401);
  });
  it('podpis bez timestampu = 401', async () => {
    const { app } = mk(false);
    const r = await app.inject({ method: 'POST', url: base, headers: { ...H, 'x-acos-dlr-signature': signDlrBody(SECRET, String(T0), 'id=1') }, payload: 'id=1' });
    expect(r.statusCode).toBe(401);
  });
  it('stary timestamp z poprawnym podpisem = 401 timestamp_out_of_window', async () => {
    const { app, statuses } = mk(false);
    const ts = String(T0 - 3_600_000);
    const r = await app.inject({ method: 'POST', url: base, headers: { ...H, 'x-acos-dlr-timestamp': ts, 'x-acos-dlr-signature': signDlrBody(SECRET, ts, 'id=1') }, payload: 'id=1' });
    expect(r.statusCode).toBe(401);
    expect(r.json()).toEqual({ error: 'timestamp_out_of_window' });
    expect(statuses).toHaveLength(0);
  });
  it('wymuszenie: sam token odrzucony, podpis przyjety', async () => {
    const { app, statuses } = mk(true);
    const tokenOnly = await app.inject({ method: 'POST', url: tokenUrl(), headers: H, payload: 'id=1' });
    expect(tokenOnly.statusCode).toBe(401);
    const ts = String(T0);
    const signed = await app.inject({ method: 'POST', url: base, headers: { ...H, 'x-acos-dlr-timestamp': ts, 'x-acos-dlr-signature': signDlrBody(SECRET, ts, 'id=1') }, payload: 'id=1' });
    expect(signed.statusCode).toBe(200);
    expect(statuses).toHaveLength(1);
  });
  it('kompatybilnosc: sam token dziala bez wymuszenia', async () => {
    const { app, statuses } = mk(false);
    const r = await app.inject({ method: 'POST', url: tokenUrl(), headers: H, payload: 'id=1' });
    expect(r.statusCode).toBe(200);
    expect(statuses).toHaveLength(1);
  });
});
