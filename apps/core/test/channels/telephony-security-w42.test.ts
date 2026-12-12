import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { DlrReplayGuard } from '../../src/channels/telephony/dlr-replay.js';
import { registerChannelTelephonyRoutes } from '../../src/channels/telephony/routes.js';
import { FixedWindowRateLimiter, assertAllowedUrl, parseCidrAllowlist, parseHostAllowlist, signDlrToken, ssrfPolicyFromEnv } from '../../src/channels/telephony/security.js';

const D0 = new Date('2026-12-04T10:00:00Z');

describe('W42 S-01: allowlista CIDR (wyjatek tylko dla CGNAT)', () => {
  it('odrzuca wpisy spoza 100.64.0.0/10 i zbyt szerokie', () => {
    expect(parseCidrAllowlist('0.0.0.0/0, 100.0.0.0/8, 10.0.0.0/8, 8.8.8.8, 100.64.0.0/9')).toHaveLength(0);
    expect(parseCidrAllowlist('100.64.0.0/10, 100.100.1.5/32')).toHaveLength(2);
  });
  it('odrzuca zera wiodace w oktecie (niejednoznaczne ósemkowo)', () => {
    expect(parseCidrAllowlist('100.064.0.0/10, 0100.64.0.1')).toHaveLength(0);
  });
  it('metadane Alibaba 100.100.100.200 tylko przez wpis /32', () => {
    const allow = parseHostAllowlist('100.100.100.200');
    const wide = ssrfPolicyFromEnv({ ACOS_TELEPHONY_ALLOW_CIDRS: '100.64.0.0/10' });
    expect(() => assertAllowedUrl('http://100.100.100.200/', allow, { policy: wide })).toThrow(/cgnat/);
    const exact = ssrfPolicyFromEnv({ ACOS_TELEPHONY_ALLOW_CIDRS: '100.100.100.200/32' });
    expect(assertAllowedUrl('http://100.100.100.200/', allow, { policy: exact }).hostname).toBe('100.100.100.200');
  });
});

describe('W42 S-01: limiter nie blokuje nowych kluczy po zapelnieniu mapy', () => {
  it('po 10000 kluczach nowy klucz nadal przechodzi (wypiera najstarszy)', () => {
    const l = new FixedWindowRateLimiter(new FakeClock(D0), 5, 60_000);
    for (let i = 0; i < 10_000; i++) l.check(`k${i}`);
    expect(l.check('nowy-legalny').allowed).toBe(true);
  });
});

describe('W42 S-01: DlrReplayGuard', () => {
  it('release pozwala ponowic zdarzenie', () => {
    const g = new DlrReplayGuard(new FakeClock(D0));
    expect(g.check('x', undefined)).toBe('ok');
    g.release('x');
    expect(g.check('x', undefined)).toBe('ok');
  });
  it('wygasle wpisy sa zdejmowane z przodu przy pelnym store', () => {
    const clock = new FakeClock(D0);
    const g = new DlrReplayGuard(clock, { ttlMs: 1000, maxEntries: 3 });
    g.check('a', undefined);
    g.check('b', undefined);
    clock.advance(1500);
    g.check('c', undefined);
    g.check('d', undefined);
    expect(g.size).toBe(2);
    expect(g.check('c', undefined)).toBe('replay');
  });
});

describe('W42 S-01: trasa DLR zwalnia id po bledzie przetwarzania', () => {
  it('blad sinka => ponowienie dostawcy jest przetwarzane, nie odrzucone jako duplikat', async () => {
    let calls = 0;
    const app = Fastify();
    registerChannelTelephonyRoutes(app, {
      dispatcher: {} as never,
      registry: {} as never,
      sink: {
        smsStatus: async () => {
          calls += 1;
          if (calls === 1) throw new Error('db_down');
        },
      } as never,
      optOuts: {} as never,
      resolver: {} as never,
      callParsers: new Map(),
      smsParsers: new Map([['sms-x', { callbackAuth: 'url-token' as const, callbackAckBody: 'ACK', parseSmsCallback: () => ({ status: { messageId: 'm' } as never }) }]]),
      webhookSecret: () => 'sekret-dlr',
      authenticate: async () => undefined,
      clock: new FakeClock(D0),
    });
    const url = `/v1/channels/sms/callback/sms-x?t=${signDlrToken('sekret-dlr', 'sms-x')}`;
    const H = { 'content-type': 'application/x-www-form-urlencoded' };
    const r1 = await app.inject({ method: 'POST', url, headers: H, payload: 'id=1' });
    expect(r1.statusCode).toBe(500);
    const r2 = await app.inject({ method: 'POST', url, headers: H, payload: 'id=1' });
    expect(r2.statusCode).toBe(200);
    expect(r2.body).toBe('ACK');
    expect(calls).toBe(2);
    const r3 = await app.inject({ method: 'POST', url, headers: H, payload: 'id=1' });
    expect(r3.statusCode).toBe(200);
    expect(r3.body).toBe('ACK'); // duplikat tez dostaje ACK dostawcy (fala 45)
  });
});
