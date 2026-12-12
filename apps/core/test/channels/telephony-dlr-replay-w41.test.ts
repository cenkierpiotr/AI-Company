import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { DlrReplayGuard } from '../../src/channels/telephony/dlr-replay.js';
import { registerChannelTelephonyRoutes } from '../../src/channels/telephony/routes.js';
import { signDlrToken } from '../../src/channels/telephony/security.js';

const D0 = new Date('2026-12-02T10:00:00Z');
const T0 = D0.getTime();
const SECRET = 'sekret-dlr';

describe('DlrReplayGuard (R-02)', () => {
  it('drugi raz to samo zdarzenie = replay, po TTL znowu ok', () => {
    const clock = new FakeClock(D0);
    const g = new DlrReplayGuard(clock, { ttlMs: 1000 });
    expect(g.check('a', undefined)).toBe('ok');
    expect(g.check('a', undefined)).toBe('replay');
    clock.advance(1001);
    expect(g.check('a', undefined)).toBe('ok');
  });
  it('okno timestampu: sekundy i ms, poza oknem i smieci odrzucone', () => {
    const g = new DlrReplayGuard(new FakeClock(D0), { windowMs: 60_000 });
    expect(g.check('b1', String(T0 - 30_000))).toBe('ok');
    expect(g.check('b2', String(Math.floor(T0 / 1000)))).toBe('ok');
    expect(g.check('b3', String(T0 - 61_000))).toBe('stale_timestamp');
    expect(g.check('b4', String(T0 + 61_000))).toBe('stale_timestamp');
    expect(g.check('b5', 'abc')).toBe('stale_timestamp');
  });
  it('limit rozmiaru store', () => {
    const g = new DlrReplayGuard(new FakeClock(D0), { maxEntries: 3 });
    for (let i = 0; i < 20; i++) g.check(`k${i}`, undefined);
    expect(g.size).toBeLessThanOrEqual(3);
  });
  it('eventId ignoruje token t i kolejnosc query', () => {
    expect(DlrReplayGuard.eventId('c', { t: 'x', a: '1', b: '2' }, 'r')).toBe(DlrReplayGuard.eventId('c', { b: '2', a: '1', t: 'y' }, 'r'));
    expect(DlrReplayGuard.eventId('c', {}, 'r1')).not.toBe(DlrReplayGuard.eventId('c', {}, 'r2'));
  });
});

describe('trasa DLR: replay', () => {
  function mk(clock: FakeClock) {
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
      clock,
    });
    return { app, statuses };
  }
  const url = () => `/v1/channels/sms/callback/sms-x?t=${signDlrToken(SECRET, 'sms-x')}`;
  const H = { 'content-type': 'application/x-www-form-urlencoded' };

  it('powtorzone DLR nie trafia drugi raz do sinka; inne body przechodzi', async () => {
    const { app, statuses } = mk(new FakeClock(D0));
    const r1 = await app.inject({ method: 'POST', url: url(), headers: H, payload: 'id=1&s=D' });
    const r2 = await app.inject({ method: 'POST', url: url(), headers: H, payload: 'id=1&s=D' });
    const r3 = await app.inject({ method: 'POST', url: url(), headers: H, payload: 'id=2&s=D' });
    expect([r1.statusCode, r2.statusCode, r3.statusCode]).toEqual([200, 200, 200]);
    expect(statuses).toHaveLength(2);
  });
  it('timestamp poza oknem = 401, brak naglowka dziala, w oknie dziala', async () => {
    const { app, statuses } = mk(new FakeClock(D0));
    const stale = await app.inject({ method: 'POST', url: url(), headers: { ...H, 'x-acos-dlr-timestamp': String(T0 - 3_600_000) }, payload: 'id=9' });
    expect(stale.statusCode).toBe(401);
    const ok = await app.inject({ method: 'POST', url: url(), headers: { ...H, 'x-acos-dlr-timestamp': String(T0) }, payload: 'id=9' });
    expect(ok.statusCode).toBe(200);
    expect(statuses).toHaveLength(1);
  });
});
