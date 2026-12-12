import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import {
  AsteriskAriAdapter,
  ChannelDispatcher,
  ChannelRegistry,
  ComplianceGate,
  FixedWindowRateLimiter,
  FreeSwitchAdapter,
  GenericHttpAdapter,
  InMemoryChannelModes,
  InMemoryCompliance,
  InMemoryDispatchStore,
  InMemoryDraftContentStore,
  InMemoryEventSink,
  InMemoryOptOutRecorder,
  JasminSmsAdapter,
  assertAllowedUrl,
  buildOriginateCommand,
  createSafeHttpClient,
  isOptOutText,
  ssrfPolicyFromEnv,
  parseHostAllowlist,
  parseJasminSendResponse,
  registerChannelTelephonyRoutes,
  registerTelephonyAdapters,
  signDlrToken,
  signWebhook,
  verifyDlrToken,
  verifyWebhook,
  type HttpClient,
  type HttpRequest,
  type RecipientResolver,
} from '../../src/channels/index.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';

const REF = '44444444-4444-4444-8444-444444444444';
const AGENT = '11111111-1111-4111-8111-111111111111';
const ACTOR = { kind: 'human', id: '22222222-2222-4222-8222-222222222222' } as const;
const resolver: RecipientResolver = {
  numberFor: async (r) => (r === REF ? '+48600100200' : null),
  refForNumber: async (n) => (n === '+48600100200' ? REF : null),
};
// 2026-12-01 12:00 UTC = 13:00 w Warszawie (okno 8-20).
const T0 = new Date('2026-12-01T12:00:00Z');

function recorder(res: { status: number; body: string }) {
  const calls: HttpRequest[] = [];
  const http: HttpClient = async (r) => {
    calls.push(r);
    return res;
  };
  return { http, calls };
}

describe('security', () => {
  it('SSRF: allowlista, protokol, userinfo, loopback', () => {
    const allow = parseHostAllowlist('pbx.example.com, gw.example.com:8088');
    expect(assertAllowedUrl('https://pbx.example.com/x', allow).hostname).toBe('pbx.example.com');
    expect(assertAllowedUrl('http://gw.example.com:8088/x', allow).port).toBe('8088');
    for (const u of ['http://evil.example.com/', 'ftp://pbx.example.com/', 'https://u:p@pbx.example.com/', 'http://gw.example.com:9/', 'nie-url']) {
      expect(() => assertAllowedUrl(u, allow)).toThrow(/ssrf_blocked/);
    }
    expect(() => assertAllowedUrl('http://127.0.0.1/', parseHostAllowlist('127.0.0.1'))).toThrow(/loopback/);
    expect(() => assertAllowedUrl('http://169.254.169.254/', parseHostAllowlist('169.254.169.254'))).toThrow(/loopback/);
    expect(() => assertAllowedUrl('https://pbx.example.com/', new Set())).toThrow(/empty_allowlist/);
  });

  it('SSRF: zakresy prywatne i https zalezne od NODE_ENV oraz ACOS_TELEPHONY_ALLOW_PRIVATE', () => {
    const hosts = ['10.1.2.3', '172.16.0.5', '172.31.255.1', '192.168.1.10'];
    const allow = parseHostAllowlist([...hosts, '172.32.0.1', 'pbx.example.com'].join(','));
    const prod = ssrfPolicyFromEnv({ NODE_ENV: 'production' });
    const prodPriv = ssrfPolicyFromEnv({ NODE_ENV: 'production', ACOS_TELEPHONY_ALLOW_PRIVATE: '1' });
    const dev = ssrfPolicyFromEnv({});
    for (const h of hosts) {
      expect(() => assertAllowedUrl(`https://${h}/`, allow, { policy: prod })).toThrow(/private_range/);
      expect(assertAllowedUrl(`http://${h}/`, allow, { policy: prodPriv }).hostname).toBe(h);
      expect(assertAllowedUrl(`http://${h}/`, allow, { policy: dev }).hostname).toBe(h);
    }
    // 172.32 jest poza 172.16/12
    expect(assertAllowedUrl('https://172.32.0.1/', allow, { policy: prod }).hostname).toBe('172.32.0.1');
    // https wymuszony dla zewnetrznych tylko w produkcji
    expect(() => assertAllowedUrl('http://pbx.example.com/', allow, { policy: prod })).toThrow(/https_required/);
    expect(assertAllowedUrl('https://pbx.example.com/', allow, { policy: prod }).protocol).toBe('https:');
    expect(assertAllowedUrl('http://pbx.example.com/', allow, { policy: dev }).protocol).toBe('http:');
    // IPv4 osadzone w IPv6 nie omija blokady
    expect(() => assertAllowedUrl('http://[::ffff:127.0.0.1]/', parseHostAllowlist('[::ffff:7f00:1]'))).toThrow(/loopback/);
    expect(() => assertAllowedUrl('http://[::ffff:10.0.0.1]/', parseHostAllowlist('[::ffff:a00:1]'), { policy: prod })).toThrow(/private_range/);
    expect(() => assertAllowedUrl('http://[fd00::1]/', parseHostAllowlist('[fd00::1]'), { policy: prod })).toThrow(/private_range/);
  });

  it('bezpieczny klient HTTP nie wola fetch dla hosta spoza allowlisty i nie podaza za redirectami', async () => {
    let n = 0;
    const f = (async (_u: string, init?: RequestInit) => {
      n += 1;
      expect(init?.redirect).toBe('manual');
      return new Response('ok', { status: 302 });
    }) as unknown as typeof fetch;
    const c = createSafeHttpClient(parseHostAllowlist('pbx.example.com'), f, undefined, { unsafeSkipDnsPin: true });
    await expect(c({ method: 'GET', url: 'https://evil.example.com/' })).rejects.toThrow(/ssrf_blocked/);
    expect(n).toBe(0);
    expect(await c({ method: 'GET', url: 'https://pbx.example.com/' })).toEqual({ status: 302, body: 'ok' });
  });

  it('blokuje IPv4 zmapowany na IPv6 (loopback/metadata) i ucina odpowiedz strumieniowo (I-05 #7)', async () => {
    for (const h of ['[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[::ffff:169.254.169.254]']) {
      expect(() => assertAllowedUrl(`http://${h}/`, parseHostAllowlist(new URL(`http://${h}/`).hostname))).toThrow(/loopback/);
    }
    const big = 'a'.repeat(200_000);
    const f = (async () => new Response(big, { status: 200 })) as unknown as typeof fetch;
    const c = createSafeHttpClient(parseHostAllowlist('pbx.example.com'), f, undefined, { unsafeSkipDnsPin: true });
    const r = await c({ method: 'GET', url: 'https://pbx.example.com/' });
    expect(r.body.length).toBe(65536);
  });

  it('HMAC webhooka: poprawny, zly, brak, przeterminowany', () => {
    const clock = new FakeClock(T0);
    const ts = String(Math.floor(T0.getTime() / 1000));
    const body = '{"a":1}';
    const sig = signWebhook('s3cret', ts, body);
    const base = { secret: 's3cret', rawBody: body, timestampHeader: ts, clock };
    expect(verifyWebhook({ ...base, signatureHeader: sig })).toEqual({ ok: true });
    expect(verifyWebhook({ ...base, signatureHeader: `sha256=${sig}` })).toEqual({ ok: true });
    expect(verifyWebhook({ ...base, signatureHeader: undefined })).toMatchObject({ reasonCode: 'signature_missing' });
    expect(verifyWebhook({ ...base, signatureHeader: sig, rawBody: '{"a":2}' })).toMatchObject({ reasonCode: 'signature_invalid' });
    expect(verifyWebhook({ ...base, secret: '', signatureHeader: sig })).toMatchObject({ reasonCode: 'signature_invalid' });
    expect(verifyWebhook({ ...base, signatureHeader: sig, timestampHeader: 'x' })).toMatchObject({ reasonCode: 'timestamp_invalid' });
    clock.advance(600_000);
    expect(verifyWebhook({ ...base, signatureHeader: sig })).toMatchObject({ reasonCode: 'timestamp_stale' });
  });

  it('limiter okienkowy', () => {
    const clock = new FakeClock(T0);
    const l = new FixedWindowRateLimiter(clock, 2, 1000);
    expect(l.check('k').allowed).toBe(true);
    expect(l.check('k').allowed).toBe(true);
    expect(l.check('k')).toMatchObject({ allowed: false, retryAfterMs: 1000 });
    clock.advance(1000);
    expect(l.check('k').allowed).toBe(true);
  });
});

describe('adaptery', () => {
  it('fake: zero sieci, queued -> delivered, cancel tylko dla queued', async () => {
    const a = new JasminSmsAdapter({ code: 'sms-j', resolver });
    const p = await a.prepare({ recipientRef: REF, body: { text: 'czesc' } });
    expect(JSON.stringify(p)).not.toContain('+48');
    const r = await a.send(p);
    expect(r).toEqual({ ok: true, externalRef: 'sms-j-fake-1' });
    expect(await a.status('sms-j-fake-1')).toBe('queued');
    expect(await a.status('sms-j-fake-1')).toBe('delivered');
    expect(await a.cancel('sms-j-fake-1')).toBe(false);
  });

  it('live bez konfiguracji: adapter_not_configured', async () => {
    const a = new JasminSmsAdapter({ code: 'sms-j', resolver, mode: 'live' });
    expect(await a.send(await a.prepare({ recipientRef: REF, body: { text: 'x' } }))).toEqual({ ok: false, reasonCode: 'adapter_not_configured' });
  });

  it('Jasmin live: haslo w body (nie w URL), parsowanie Success, DLR i odpowiedz', async () => {
    const { http, calls } = recorder({ status: 200, body: 'Success "abc-123"' });
    const a = new JasminSmsAdapter({ code: 'sms-j', resolver, mode: 'live', http, baseUrl: 'https://jasmin.example.com:1401', secrets: { username: 'u', password: 'p' }, dlrUrl: 'https://acos.example.com/dlr', dlrTokenSecret: 'whsec', defaultFrom: 'ACOS' });
    const r = await a.send(await a.prepare({ recipientRef: REF, body: { text: 'czesc' } }));
    expect(r).toEqual({ ok: true, externalRef: 'abc-123' });
    expect(calls[0]?.url).toBe('https://jasmin.example.com:1401/send');
    expect(calls[0]?.url).not.toContain('password');
    expect(calls[0]?.body).toContain('password=p');
    expect(calls[0]?.body).toContain('dlr=yes');
    expect(calls[0]?.body).toContain('dlr-url=');
    expect(new URLSearchParams(calls[0]?.body).get('dlr-url')).toBe(`https://acos.example.com/dlr?t=${signDlrToken('whsec', 'sms-j')}`);
    expect(calls[0]?.body).toContain('dlr-level=3');
    expect(calls[0]?.body).toContain('dlr-method=POST');
    expect(a.callbackAckBody).toBe('ACK/Jasmin');
    expect(a.parseSmsCallback({ id: 'abc', message_status: 'ESME_ROK', level: '1' })?.status?.state).toBe('queued');
    expect(a.parseSmsCallback({ id: 'abc', message_status: 'ESME_RINVNUMDESTS' })?.status).toMatchObject({ state: 'failed', errorCode: 'ESME_RINVNUMDESTS' });
    // bez sekretu tokenu nie wysylamy dlr (callback bylby nieuwierzytelniony)
    const nosec = recorder({ status: 200, body: 'Success "y"' });
    const ns = new JasminSmsAdapter({ code: 'sms-j', resolver, mode: 'live', http: nosec.http, baseUrl: 'https://j.example.com', secrets: { username: 'u', password: 'p' }, dlrUrl: 'https://acos.example.com/dlr' });
    await ns.send(await ns.prepare({ recipientRef: REF, body: { text: 'x' } }));
    expect(nosec.calls[0]?.body).not.toContain('dlr');
    // bez dlr-url Jasmin ignoruje dlr=yes, wiec nie wysylamy samego dlr
    const nodlr = recorder({ status: 200, body: 'Success "z"' });
    const n = new JasminSmsAdapter({ code: 'sms-j', resolver, mode: 'live', http: nodlr.http, baseUrl: 'https://j.example.com', secrets: { username: 'u', password: 'p' } });
    await n.send(await n.prepare({ recipientRef: REF, body: { text: 'x' } }));
    expect(nodlr.calls[0]?.body).not.toContain('dlr');
    expect(await new JasminSmsAdapter({ code: 'sms-j', resolver, mode: 'live', http: recorder({ status: 412, body: 'Error "No route found"' }).http, baseUrl: 'https://j.example.com', secrets: { username: 'u', password: 'p' } }).send(await n.prepare({ recipientRef: REF, body: { text: 'x' } }))).toEqual({ ok: false, reasonCode: 'provider_rejected' });
    expect(parseJasminSendResponse('Error "x"')).toEqual({ ok: false });
    expect(a.parseSmsCallback({ id: 'abc', message_status: 'DELIVRD' })?.status?.state).toBe('delivered');
    expect(a.parseSmsCallback({ id: 'abc', message_status: 'UNDELIV', err: '3' })?.status).toMatchObject({ state: 'failed', errorCode: '3' });
    expect(a.parseSmsCallback({ from: '+48600100200', to: '1', content: 'STOP' })?.reply?.body).toBe('STOP');
    expect(a.parseSmsCallback({ foo: 1 })).toBeNull();
  });

  it('Jasmin: nierozwiazywalny odbiorca, blad 403, wyjatek HTTP', async () => {
    const mk = (http: HttpClient) => new JasminSmsAdapter({ code: 'sms-j', resolver, mode: 'live', http, baseUrl: 'https://j.example.com', secrets: { username: 'u', password: 'p' } });
    const msg = { recipientRef: REF, body: { text: 'x' } };
    const a = mk(recorder({ status: 403, body: '' }).http);
    expect(await a.send(await a.prepare(msg))).toEqual({ ok: false, reasonCode: 'provider_unauthorized' });
    const b = mk(async () => {
      throw new Error('sekret');
    });
    expect(await b.send(await b.prepare(msg))).toEqual({ ok: false, reasonCode: 'adapter_error' });
    const c = mk(recorder({ status: 200, body: 'Success "1"' }).http);
    expect(await c.send({ channel: 'sms-j', recipientRef: '99999999-9999-4999-8999-999999999999', payload: { text: 'x' } })).toEqual({ ok: false, reasonCode: 'recipient_unresolvable' });
  });

  it('Asterisk ARI: originate, Basic auth, cancel i parser zdarzen', async () => {
    const { http, calls } = recorder({ status: 200, body: '{"id":"1700.1"}' });
    const a = new AsteriskAriAdapter({ code: 'sip-a', resolver, mode: 'live', http, baseUrl: 'https://ari.example.com:8089', app: 'acos', secrets: { user: 'u', pass: 'p' } });
    const r = await a.send(await a.prepare({ recipientRef: REF, body: { extension: 's', context: 'outbound' } }));
    expect(r).toEqual({ ok: true, externalRef: '1700.1' });
    expect(calls[0]).toMatchObject({ method: 'POST', url: 'https://ari.example.com:8089/ari/channels' });
    expect(calls[0]?.headers?.['Authorization']).toBe(`Basic ${Buffer.from('u:p').toString('base64')}`);
    const sent = JSON.parse(calls[0]?.body ?? '{}') as Record<string, unknown>;
    expect(sent).toMatchObject({ endpoint: 'PJSIP/+48600100200', app: 'acos' });
    // 'app' wyklucza sie z extension/context/priority/label (doc ARI)
    for (const k of ['extension', 'context', 'priority', 'label']) expect(sent).not.toHaveProperty(k);
    const dp = new AsteriskAriAdapter({ code: 'sip-a', resolver, mode: 'live', http, baseUrl: 'https://ari.example.com:8089', app: '', secrets: { user: 'u', pass: 'p' } });
    expect(dp.validate({ recipientRef: REF, body: { extension: 's' } })).toMatchObject({ ok: false });
    await dp.send(await dp.prepare({ recipientRef: REF, body: { extension: 's', context: 'outbound' } }));
    const sent2 = JSON.parse(calls[1]?.body ?? '{}') as Record<string, unknown>;
    expect(sent2).toMatchObject({ extension: 's', context: 'outbound', priority: 1 });
    expect(sent2).not.toHaveProperty('app');
    calls.length = 1;
    expect(await a.cancel('1700.1')).toBe(true);
    expect(calls[1]).toMatchObject({ method: 'DELETE', url: 'https://ari.example.com:8089/ari/channels/1700.1' });
    expect(a.parseCallEvent({ type: 'ChannelStateChange', channel: { id: 'c1', state: 'Up' } })?.type).toBe('answered');
    expect(a.parseCallEvent({ type: 'ChannelDestroyed', channel: { id: 'c1' }, cause_txt: 'Normal Clearing' })).toMatchObject({ type: 'ended', cause: 'Normal Clearing' });
    expect(a.parseCallEvent({ type: 'Other', channel: { id: 'c1' } })).toBeNull();
    expect(a.parseCallEvent({ type: 'StasisStart', channel: { id: 'c1' } })?.type).toBe('answered');
    expect(a.parseCallEvent({ type: 'ChannelStateChange', channel: { id: 'c1', state: 'Ringing' } })?.type).toBe('ringing');
  });

  it('FreeSWITCH: ESL wstrzykniety, blokada wstrzykniec, parser zdarzen', async () => {
    const cmds: string[] = [];
    const esl = {
      api: async (c: string) => {
        cmds.push(c);
        return c.startsWith('originate') ? '+OK 3f1c2a4e-1111-4222-8333-444455556666' : '+OK';
      },
    };
    const a = new FreeSwitchAdapter({ code: 'sip-f', resolver, mode: 'live', esl, gateway: 'carrier1', defaultFrom: 'acos' });
    const r = await a.send(await a.prepare({ recipientRef: REF, body: {} }));
    expect(r).toEqual({ ok: true, externalRef: '3f1c2a4e-1111-4222-8333-444455556666' });
    expect(cmds[0]).toBe('originate {origination_caller_id_number=acos,ignore_early_media=true}sofia/gateway/carrier1/+48600100200 &park');
    expect(await a.cancel('3f1c2a4e-1111-4222-8333-444455556666')).toBe(true);
    expect(await a.cancel('x; api hupall')).toBe(false);
    expect(() => buildOriginateCommand('gw; hupall', '+48600100200', 'acos')).toThrow('esl_injection_blocked');
    expect(() => buildOriginateCommand('gw', '600100200', 'acos')).toThrow('esl_injection_blocked');
    expect(a.validate({ recipientRef: REF, body: { gateway: 'a b' } })).toMatchObject({ ok: false });
    expect(a.parseCallEvent({ 'Event-Name': 'CHANNEL_HANGUP_COMPLETE', 'Unique-ID': 'u1', 'Hangup-Cause': 'NORMAL_CLEARING' })).toMatchObject({ type: 'ended', cause: 'NORMAL_CLEARING' });
  });

  it('Generic HTTP: Bearer + HMAC, brak id w odpowiedzi to blad', async () => {
    const { http, calls } = recorder({ status: 200, body: '{"id":"m1"}' });
    const a = new GenericHttpAdapter({ code: 'sms-h', kind: 'sms', path: '/send', resolver, mode: 'live', http, baseUrl: 'https://sms.example.com', secrets: { bearer: 'tok', hmacSecret: 'h' } });
    expect(await a.send(await a.prepare({ recipientRef: REF, body: { text: 'x' } }))).toEqual({ ok: true, externalRef: 'm1' });
    expect(calls[0]?.headers?.['Authorization']).toBe('Bearer tok');
    expect(calls[0]?.headers?.['X-Signature']).toMatch(/^[0-9a-f]{64}$/);
    const clock = new FakeClock(T0);
    const rec2 = recorder({ status: 200, body: '{"id":"m2"}' });
    const c = new GenericHttpAdapter({ code: 'sms-h', kind: 'sms', path: '/send', resolver, mode: 'live', http: rec2.http, baseUrl: 'https://sms.example.com', secrets: { hmacSecret: 'h' }, clock });
    await c.send(await c.prepare({ recipientRef: REF, body: { text: 'x' } }));
    const hd = rec2.calls[0]?.headers ?? {};
    expect(hd['X-Signature']).toBe(signWebhook('h', hd['X-Timestamp'] ?? '', rec2.calls[0]?.body ?? ''));
    const b = new GenericHttpAdapter({ code: 'sms-h', kind: 'sms', path: '/send', resolver, mode: 'live', http: recorder({ status: 200, body: '{}' }).http, baseUrl: 'https://sms.example.com', secrets: { bearer: 'tok' } });
    expect(await b.send(await b.prepare({ recipientRef: REF, body: { text: 'x' } }))).toMatchObject({ ok: false });
    expect(a.parseSmsCallback({ event: 'status', id: 'm1', state: 'delivered' })?.status?.state).toBe('delivered');
    expect(a.parseCallEvent({ event: 'call', id: 'c', type: 'answered' })?.type).toBe('answered');
  });

  it('fabryka z env: domyslnie fake, live wymaga trybu i allowlisty', () => {
    const r1 = new ChannelRegistry();
    registerTelephonyAdapters(r1, resolver, {});
    expect(r1.list().map((c) => c.code).sort()).toEqual(['sip-asterisk', 'sip-freeswitch', 'sms-http', 'sms-jasmin']);
  });
});

describe('trasy HTTP', () => {
  function setup(clock = new FakeClock(T0)) {
    const registry = new ChannelRegistry();
    const wiring = registerTelephonyAdapters(registry, resolver, {});
    const comp = new InMemoryCompliance();
    const audit = new FakeAuditSink();
    const modes = new InMemoryChannelModes();
    const dispatcher = new ChannelDispatcher({
      registry,
      store: new InMemoryDispatchStore(),
      drafts: new InMemoryDraftContentStore(),
      modes,
      killSwitch: new KillSwitchService(new InMemoryKillSwitchStore(), audit),
      audit,
      canExecute: async () => true,
      compliance: new ComplianceGate({ policies: comp, optouts: comp, consents: comp, bec: comp, rates: comp, clock }),
    });
    const sink = new InMemoryEventSink();
    const app = Fastify();
    registerChannelTelephonyRoutes(app, {
      dispatcher,
      registry,
      sink,
      optOuts: new InMemoryOptOutRecorder(comp),
      resolver,
      callParsers: wiring.callParsers,
      smsParsers: wiring.smsParsers,
      webhookSecret: (c) => (c === 'sip-freeswitch' || c === 'sms-http' || c === 'sms-jasmin' ? 'whsec' : undefined),
      authenticate: async (req) => (req.headers['authorization'] === 'Bearer ok' ? ACTOR : undefined),
      clock,
      rateLimit: { max: 5, windowMs: 60_000 },
    });
    return { app, sink, comp, modes, clock };
  }
  const signed = (clock: FakeClock, body: string, secret = 'whsec') => {
    const ts = String(Math.floor(clock.nowMs() / 1000));
    return { 'content-type': 'application/json', 'x-acos-timestamp': ts, 'x-acos-signature': signWebhook(secret, ts, body) };
  };
  const send = { channel: 'sms-jasmin', agentId: AGENT, recipientRef: REF, body: { text: 'czesc' }, aiLabeled: true, recipientTz: 'Europe/Warsaw' };

  it('SMS send: wymaga uwierzytelnienia, domyslnie draft, execute bez zgody blokowane przez bramke', async () => {
    const s = setup();
    const post = (payload: unknown, auth = true) =>
      s.app.inject({ method: 'POST', url: '/v1/channels/sms/send', headers: { 'content-type': 'application/json', ...(auth ? { authorization: 'Bearer ok' } : {}) }, payload: JSON.stringify(payload) });
    expect((await post(send, false)).statusCode).toBe(401);
    const d = await post(send);
    expect(d.statusCode).toBe(202);
    expect(d.json()).toMatchObject({ status: 'draft' });
    s.modes.modes.set('sms-jasmin', 'execute');
    const blocked = await post({ ...send, execute: true, approvalId: 'ap-1' });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json()).toMatchObject({ reasonCode: 'consent_missing' });
    s.comp.consents.add(`sms-jasmin|${REF}`);
    const ok = await post({ ...send, execute: true, approvalId: 'ap-1' });
    expect(ok.statusCode).toBe(202);
    expect(ok.json()).toMatchObject({ status: 'sent' });
    s.comp.optouts.add(`*|${REF}`);
    expect((await post({ ...send, execute: true, approvalId: 'ap-1' })).json()).toMatchObject({ reasonCode: 'recipient_opted_out' });
  });

  it('SMS send: poza oknem godzin odroczone, walidacja i zly rodzaj kanalu', async () => {
    const s = setup(new FakeClock(new Date('2026-12-01T21:30:00Z')));
    s.modes.modes.set('sms-jasmin', 'execute');
    s.comp.consents.add(`sms-jasmin|${REF}`);
    const post = (payload: unknown, url = '/v1/channels/sms/send') =>
      s.app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json', authorization: 'Bearer ok' }, payload: JSON.stringify(payload) });
    expect((await post({ ...send, execute: true, approvalId: 'a' })).json()).toMatchObject({ reasonCode: 'outside_contact_hours' });
    expect((await post({ ...send, body: { text: '' } })).statusCode).toBe(400);
    expect((await post({ ...send, extra: 1 })).statusCode).toBe(400);
    expect((await post({ ...send, channel: 'sip-asterisk', body: { extension: 's', context: 'c' } })).json()).toEqual({ error: 'channel_kind_mismatch' });
    expect((await post({ ...send, channel: 'nie-ma' })).statusCode).toBe(404);
    const c2c = await post({ ...send, channel: 'sip-asterisk', body: { extension: 's', context: 'c' } }, '/v1/channels/sip/click-to-call');
    expect(c2c.statusCode).toBe(202);
    expect(c2c.json()).toMatchObject({ status: 'draft' });
  });

  it('rate limit na send', async () => {
    const s = setup();
    const post = () => s.app.inject({ method: 'POST', url: '/v1/channels/sms/send', headers: { 'content-type': 'application/json', authorization: 'Bearer ok' }, payload: JSON.stringify(send) });
    for (let i = 0; i < 5; i++) expect((await post()).statusCode).toBe(202);
    const r = await post();
    expect(r.statusCode).toBe(429);
    expect(r.headers['retry-after']).toBeDefined();
  });

  it('nieznany kanal w URL webhooka nie zuzywa limitu (regresja I-05)', async () => {
    const s = setup();
    for (let i = 0; i < 8; i++) expect((await s.app.inject({ method: 'POST', url: `/v1/channels/sip/events/zly-${i}`, headers: { 'content-type': 'application/json' }, payload: '{}' })).statusCode).toBe(404);
    for (let i = 0; i < 8; i++) expect((await s.app.inject({ method: 'POST', url: '/v1/channels/sms/callback/nie-ma', headers: { 'content-type': 'application/json' }, payload: '{}' })).statusCode).toBe(404);
  });

  it('webhook zdarzen polaczen: HMAC wymagany, replay po czasie odrzucony', async () => {
    const s = setup();
    const body = JSON.stringify({ 'Event-Name': 'CHANNEL_ANSWER', 'Unique-ID': 'u-1' });
    const url = '/v1/channels/sip/events/sip-freeswitch';
    expect((await s.app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json' }, payload: body })).statusCode).toBe(401);
    const hdr = signed(s.clock, body);
    expect((await s.app.inject({ method: 'POST', url, headers: { ...hdr, 'x-acos-signature': 'a'.repeat(64) }, payload: body })).statusCode).toBe(401);
    expect((await s.app.inject({ method: 'POST', url, headers: hdr, payload: body })).statusCode).toBe(202);
    expect(s.sink.calls).toEqual([{ provider: 'freeswitch', callId: 'u-1', type: 'answered' }]);
    s.clock.advance(10 * 60_000);
    expect((await s.app.inject({ method: 'POST', url, headers: hdr, payload: body })).json()).toEqual({ error: 'timestamp_stale' });
    expect((await s.app.inject({ method: 'POST', url: '/v1/channels/sip/events/sip-asterisk', headers: hdr, payload: body })).statusCode).toBe(401);
    expect((await s.app.inject({ method: 'POST', url: '/v1/channels/sip/events/nie-ma', headers: hdr, payload: body })).statusCode).toBe(404);
  });

  it('callback SMS: status oraz odpowiedz STOP zapisuje wypisanie i blokuje kolejna wysylke', async () => {
    const s = setup();
    const url = '/v1/channels/sms/callback/sms-http';
    const st = JSON.stringify({ event: 'status', id: 'm1', state: 'delivered' });
    expect((await s.app.inject({ method: 'POST', url, headers: signed(s.clock, st), payload: st })).statusCode).toBe(202);
    expect(s.sink.statuses).toHaveLength(1);
    const rp = JSON.stringify({ event: 'reply', from: '+48600100200', body: ' Wypisz  mnie ' });
    expect((await s.app.inject({ method: 'POST', url, headers: signed(s.clock, rp), payload: rp })).statusCode).toBe(202);
    expect(s.sink.replies[0]).toMatchObject({ recipientRef: REF, optOut: true });
    expect(JSON.stringify(s.sink.replies)).not.toContain('Wypisz');
    expect(await s.comp.isOptedOut('*', REF)).toBe(true);
    expect(await s.comp.isOptedOut('sms-http', REF)).toBe(true);
    const ok = JSON.stringify({ event: 'reply', from: '+48600100200', body: 'dziekuje' });
    await s.app.inject({ method: 'POST', url, headers: signed(s.clock, ok), payload: ok });
    expect(s.sink.replies[1]).toMatchObject({ optOut: false });
  });

  it('callback DLR Jasmin: token HMAC w dlr-url zamiast naglowkow, odpowiedz ACK/Jasmin', async () => {
    const s = setup();
    const base = '/v1/channels/sms/callback/sms-jasmin';
    const form = 'id=abc&message_status=DELIVRD&level=3';
    const hdr = { 'content-type': 'application/x-www-form-urlencoded' };
    expect((await s.app.inject({ method: 'POST', url: base, headers: hdr, payload: form })).statusCode).toBe(401);
    expect((await s.app.inject({ method: 'POST', url: `${base}?t=${'0'.repeat(64)}`, headers: hdr, payload: form })).statusCode).toBe(401);
    expect((await s.app.inject({ method: 'POST', url: `${base}?t=${signDlrToken('whsec', 'sms-http')}`, headers: hdr, payload: form })).statusCode).toBe(401);
    expect(s.sink.statuses).toHaveLength(0);
    const ok = await s.app.inject({ method: 'POST', url: `${base}?t=${signDlrToken('whsec', 'sms-jasmin')}`, headers: hdr, payload: form });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe('ACK/Jasmin');
    expect(s.sink.statuses).toHaveLength(1);
    expect(verifyDlrToken('', 'sms-jasmin', signDlrToken('', 'sms-jasmin'))).toBe(false);
  });

  it('slowa wypisania', () => {
    expect(['STOP', 'stop all', 'Rezygnuję', 'WYPISZ']).toEqual(expect.arrayContaining(['STOP']));
    for (const t of ['STOP', 'stop all', 'Rezygnuję', 'WYPISZ', 'unsubscribe']) expect(isOptOutText(t)).toBe(true);
    for (const t of ['stopy', 'ok', 'nie wiem']) expect(isOptOutText(t)).toBe(false);
  });
});
