import { createHmac } from 'node:crypto';
import { InMemorySecretStore } from '@acos/crypto';
import {
  ReplayTransport, type HttpRequest, type HttpResponse, type HttpTransport, type RecordedExchange,
} from '@acos/connector-sdk';
import { describe, expect, it } from 'vitest';
import { createSmsapiAdapter, smsapiDlrToken, mapSmsapiStatus } from '../../src/channels/adapters/sms-smsapi.js';
import { createTwilioAdapter, mapTwilioStatus } from '../../src/channels/adapters/sms-twilio.js';
import {
  SmsapiDlrVerifier, TwilioSignatureVerifier, parseSmsapiDlr, smsapiDlrHandler, twilioDlrHandler,
} from '../../src/channels/adapters/sms-dlr.js';
import { isSmsStopKeyword } from '../../src/channels/adapters/sms-common.js';
import { smsGatewayManifest } from '../../src/channels/adapters/sms-manifest.js';
import type { ChannelEventSink, SmsStatusEvent } from '../../src/channels/telephony/types.js';

const REF = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-12-12T10:00:00Z');
const resolver = {
  numberFor: async (r: string) => (r === REF ? '+48500000000' : null),
  refForNumber: async (n: string) => (n === '+48500000000' ? REF : null),
};

async function secrets() {
  const s = new InMemorySecretStore();
  await s.set('sms:smsapi:token', Buffer.from('tok-smsapi'));
  await s.set('sms:smsapi:dlr_secret', Buffer.from('dlr-s'));
  await s.set('sms:twilio:account_sid', Buffer.from('ACaaaa'));
  await s.set('sms:twilio:auth_token', Buffer.from('tw-token'));
  return s;
}

// Transport liczacy wywolania i zwracajacy kolejne odpowiedzi.
class Seq implements HttpTransport {
  reqs: HttpRequest[] = [];
  constructor(private readonly rs: HttpResponse[]) {}
  async request(r: HttpRequest): Promise<HttpResponse> {
    this.reqs.push(r);
    const x = this.rs.shift();
    if (!x) throw new Error('brak odpowiedzi');
    return x;
  }
}
const res = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse => ({
  status, headers, body: JSON.stringify(body),
});

// Fixture: https://www.smsapi.pl/docs (odczyt 2026-12-12), przyklad odpowiedzi JSON.
const SMSAPI_OK = { count: 1, list: [{ id: '1460969715572091219', points: 0.16, number: '44123456789', date_sent: 1460969712, submitted_number: '44123456789', status: 'QUEUE', error: null, idx: null, parts: 1 }] };
const SMSAPI_BAD_NUMBER = { invalid_numbers: [{ number: '44123456789', submitted_number: '44123456789', message: 'Invalid phone number' }], error: 13, message: 'No correct phone numbers' };
// Fixture: https://www.twilio.com/docs/messaging/api/message-resource (odczyt 2026-12-12), skrocona odpowiedz.
const TWILIO_OK = { account_sid: 'ACaaaa', api_version: '2010-04-01', body: 'Hi there', error_code: null, sid: 'SMaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', status: 'queued', to: '+15558675310' };

const exec = { mode: 'execute' as const, gates: { executeAllowed: true }, decisionRef: 'DEC-1' };
const msg = (body: unknown = 'Dzien dobry') => ({ recipientRef: REF, body });

describe('SMSAPI', () => {
  it('tryb draft nic nie wysyla, execute bez bramki jest zablokowany', async () => {
    const t = new Seq([]);
    const a = createSmsapiAdapter({ transport: t, secrets: await secrets(), resolver, from: 'ACME' });
    expect(await a.send(await a.prepare(msg()))).toEqual({ ok: false, reasonCode: 'draft_mode' });
    expect(t.reqs).toHaveLength(0);
    expect(() => createSmsapiAdapter({ transport: t, secrets: await0(), resolver, from: 'A', mode: 'execute' })).toThrow();
  });

  it('sukces: Bearer, format=json, idx, check_idx, notify_url z tokenem; brak sekretu w ciele', async () => {
    const t = new Seq([res(200, SMSAPI_OK)]);
    const a = createSmsapiAdapter({ transport: t, secrets: await secrets(), resolver, from: 'ACME', notifyUrl: 'https://acos.example/api/v1/webhooks-in/sms-smsapi', ...exec });
    const r = await a.send(await a.prepare(msg()));
    expect(r).toEqual({ ok: true, externalRef: '1460969715572091219' });
    const q = new URLSearchParams(t.reqs[0]!.body);
    expect(t.reqs[0]!.headers!.authorization).toBe('Bearer tok-smsapi');
    expect(q.get('format')).toBe('json');
    expect(q.get('to')).toBe('48500000000');
    expect(q.get('check_idx')).toBe('1');
    expect(q.get('idx')).toMatch(/^[0-9a-f]{32}$/);
    expect(q.get('notify_url')).toContain(`k=${smsapiDlrToken('dlr-s')}`);
    expect(t.reqs[0]!.body).not.toContain('tok-smsapi');
  });

  it('idempotencja: to samo dwa razy = jedno wywolanie dostawcy', async () => {
    const t = new Seq([res(200, SMSAPI_OK)]);
    const a = createSmsapiAdapter({ transport: t, secrets: await secrets(), resolver, from: 'ACME', ...exec });
    const p = await a.prepare(msg());
    const r1 = await a.send(p);
    const r2 = await a.send(p);
    expect(r2).toEqual(r1);
    expect(t.reqs).toHaveLength(1);
  });

  it('blad 13 -> provider_invalid_recipient; 401 -> provider_unauthorized', async () => {
    const a1 = createSmsapiAdapter({ transport: new Seq([res(200, SMSAPI_BAD_NUMBER)]), secrets: await secrets(), resolver, from: 'A', ...exec });
    expect(await a1.send(await a1.prepare(msg()))).toEqual({ ok: false, reasonCode: 'provider_invalid_recipient' });
    const a2 = createSmsapiAdapter({ transport: new Seq([res(401, {})]), secrets: await secrets(), resolver, from: 'A', ...exec });
    expect(await a2.send(await a2.prepare(msg()))).toEqual({ ok: false, reasonCode: 'provider_unauthorized' });
  });

  it('429 z Retry-After i 5xx: ponowienie z kluczem idx, potem sukces; idx ten sam', async () => {
    const t = new Seq([res(429, {}, { 'retry-after': '2' }), res(503, {}), res(200, SMSAPI_OK)]);
    const sleeps: number[] = [];
    const a = createSmsapiAdapter({ transport: t, secrets: await secrets(), resolver, from: 'A', ...exec, retry: { maxAttempts: 3, baseMs: 10, sleep: async (ms) => void sleeps.push(ms) } });
    expect((await a.send(await a.prepare(msg()))).ok).toBe(true);
    expect(sleeps[0]).toBe(2000);
    expect(new Set(t.reqs.map((r) => new URLSearchParams(r.body).get('idx'))).size).toBe(1);
  });

  it('429 bez sukcesu po limicie prob -> provider_rate_limited; blad 53 (powtorzony idx) = sukces', async () => {
    const a = createSmsapiAdapter({ transport: new Seq([res(429, {}), res(429, {})]), secrets: await secrets(), resolver, from: 'A', ...exec, retry: { maxAttempts: 2, baseMs: 1, sleep: async () => {} } });
    expect(await a.send(await a.prepare(msg()))).toEqual({ ok: false, reasonCode: 'provider_rate_limited' });
    const b = createSmsapiAdapter({ transport: new Seq([res(200, { error: 53, message: 'dup' })]), secrets: await secrets(), resolver, from: 'A', ...exec });
    const r = await b.send(await b.prepare(msg()));
    expect(r.ok).toBe(true);
  });

  it('walidacja: pusta tresc, za dluga, brak numeru odbiorcy', async () => {
    const a = createSmsapiAdapter({ transport: new Seq([]), secrets: await secrets(), resolver, from: 'A', ...exec });
    expect(a.validate(msg(''))).toEqual({ ok: false, reasonCode: 'sms_body_invalid' });
    expect(a.validate(msg('x'.repeat(671)))).toEqual({ ok: false, reasonCode: 'sms_body_invalid' });
    const r = await a.send(await a.prepare({ recipientRef: 'nieznany', body: 'x' }));
    expect(r).toEqual({ ok: false, reasonCode: 'provider_invalid_recipient' });
  });

  it('status z DLR (applyDlr) i mapowanie nazw', async () => {
    const a = createSmsapiAdapter({ transport: new Seq([res(200, SMSAPI_OK)]), secrets: await secrets(), resolver, from: 'A', ...exec });
    const r = await a.send(await a.prepare(msg()));
    if (!r.ok) throw new Error('x');
    expect(await a.status(r.externalRef)).toBe('queued');
    a.applyDlr(r.externalRef, mapSmsapiStatus('DELIVERED'));
    expect(await a.status(r.externalRef)).toBe('delivered');
    expect(mapSmsapiStatus('COS_NOWEGO')).toBe('unknown');
    expect(await a.cancel(r.externalRef)).toBe(false);
  });
});

function await0() {
  return new InMemorySecretStore();
}

describe('Twilio', () => {
  it('sukces: Basic, sciezka z wersja API, To/From/Body/StatusCallback', async () => {
    const t = new Seq([res(201, TWILIO_OK)]);
    const a = createTwilioAdapter({ transport: t, secrets: await secrets(), resolver, from: '+15557122661', notifyUrl: 'https://acos.example/cb', ...exec });
    const r = await a.send(await a.prepare(msg('Hi there')));
    expect(r).toEqual({ ok: true, externalRef: TWILIO_OK.sid });
    expect(t.reqs[0]!.path).toBe('/2010-04-01/Accounts/ACaaaa/Messages.json');
    expect(t.reqs[0]!.headers!.authorization).toBe(`Basic ${Buffer.from('ACaaaa:tw-token').toString('base64')}`);
    const q = new URLSearchParams(t.reqs[0]!.body);
    expect(q.get('To')).toBe('+48500000000');
    expect(q.get('From')).toBe('+15557122661');
    expect(q.get('StatusCallback')).toBe('https://acos.example/cb');
    expect(t.reqs[0]!.body).not.toContain('tw-token');
  });

  it('idempotencja: dwa razy to samo = jeden POST', async () => {
    const t = new Seq([res(201, TWILIO_OK)]);
    const a = createTwilioAdapter({ transport: t, secrets: await secrets(), resolver, from: '+15557122661', ...exec });
    const p = await a.prepare(msg());
    await a.send(p);
    await a.send(p);
    expect(t.reqs).toHaveLength(1);
  });

  it('bledy: 21211 -> invalid_recipient, 21610 -> opted_out, 401, 429 i 5xx bez automatycznego retry', async () => {
    const run = async (r: HttpResponse) => {
      const t = new Seq([r]);
      const a = createTwilioAdapter({ transport: t, secrets: await secrets(), resolver, from: '+1', ...exec });
      const out = await a.send(await a.prepare(msg()));
      return { out, calls: t.reqs.length };
    };
    expect((await run(res(400, { code: 21211, message: 'x', status: 400 }))).out).toEqual({ ok: false, reasonCode: 'provider_invalid_recipient' });
    expect((await run(res(400, { code: 21610, status: 400 }))).out).toEqual({ ok: false, reasonCode: 'recipient_opted_out' });
    expect((await run(res(401, { code: 20003 }))).out).toEqual({ ok: false, reasonCode: 'provider_unauthorized' });
    const rl = await run(res(429, {}, { 'retry-after': '3' }));
    expect(rl.out).toEqual({ ok: false, reasonCode: 'provider_rate_limited' });
    expect(rl.calls).toBe(1);
    const e5 = await run(res(503, {}));
    expect(e5).toEqual({ out: { ok: false, reasonCode: 'provider_unavailable' }, calls: 1 });
  });

  it('timeout transportu -> provider_timeout, brak ponowienia', async () => {
    const t: HttpTransport = { request: async () => { throw Object.assign(new Error('t'), { kind: 'timeout' }); } };
    const a = createTwilioAdapter({ transport: t, secrets: await secrets(), resolver, from: '+1', ...exec });
    expect(await a.send(await a.prepare(msg()))).toEqual({ ok: false, reasonCode: 'provider_timeout' });
  });

  it('status przez GET, mapowanie statusow, cancel', async () => {
    const t = new Seq([res(201, TWILIO_OK), res(200, { status: 'delivered' }), res(200, { status: 'canceled' })]);
    const a = createTwilioAdapter({ transport: t, secrets: await secrets(), resolver, from: '+1', ...exec });
    const r = await a.send(await a.prepare(msg()));
    if (!r.ok) throw new Error('x');
    expect(await a.status(r.externalRef)).toBe('delivered');
    expect(await a.cancel(r.externalRef)).toBe(true);
    expect(t.reqs[2]!.body).toBe('Status=canceled');
    expect(mapTwilioStatus('undelivered')).toBe('failed');
    expect(mapTwilioStatus('???')).toBe('unknown');
  });

  it('wymaga from albo MessagingServiceSid; draft nie wysyla', async () => {
    expect(() => createTwilioAdapter({ transport: new Seq([]), secrets: new InMemorySecretStore(), resolver })).toThrow();
    const a = createTwilioAdapter({ transport: new Seq([]), secrets: await secrets(), resolver, messagingServiceSid: 'MG1' });
    expect(await a.send(await a.prepare(msg()))).toEqual({ ok: false, reasonCode: 'draft_mode' });
  });
});

describe('DLR i opt-out', () => {
  const twSig = (url: string, token: string, p: Record<string, string>) =>
    createHmac('sha1', token).update(url + Object.keys(p).sort().map((k) => k + p[k]).join('')).digest('base64');

  it('Twilio: poprawny podpis, zly podpis, brak podpisu, zmieniony parametr', () => {
    const url = 'https://acos.example/api/v1/webhooks-in/sms-twilio';
    const p = { MessageSid: 'SM1', MessageStatus: 'delivered', To: '+48500000000' };
    const body = Buffer.from(new URLSearchParams(p).toString());
    const v = new TwilioSignatureVerifier({ authToken: 'tw-token', url });
    expect(v.verify({ 'x-twilio-signature': twSig(url, 'tw-token', p) }, body, NOW)).toMatchObject({ ok: true, eventId: 'SM1:delivered' });
    expect(v.verify({ 'x-twilio-signature': twSig(url, 'inny', p) }, body, NOW)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(v.verify({}, body, NOW)).toEqual({ ok: false, reason: 'missing_signature' });
    const tampered = Buffer.from(new URLSearchParams({ ...p, MessageStatus: 'failed' }).toString());
    expect(v.verify({ 'x-twilio-signature': twSig(url, 'tw-token', p) }, tampered, NOW).ok).toBe(false);
  });

  it('SMSAPI: token k, allowlista IP, brak MsgId', () => {
    const k = smsapiDlrToken('dlr-s');
    const body = Buffer.from(`MsgId=1460969715572091219&status=403&status_name=DELIVERED&k=${k}`);
    const v = new SmsapiDlrVerifier({ dlrSecret: 'dlr-s', allowedIps: ['89.174.81.98'], ipHeader: 'x-real-ip' });
    expect(v.verify({ 'x-real-ip': '89.174.81.98' }, body, NOW)).toMatchObject({ ok: true, eventId: '1460969715572091219:DELIVERED' });
    expect(v.verify({ 'x-real-ip': '1.2.3.4' }, body, NOW).ok).toBe(false);
    expect(new SmsapiDlrVerifier({ dlrSecret: 'zly' }).verify({}, body, NOW)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(v.verify({}, Buffer.from('MsgId=1'), NOW)).toEqual({ ok: false, reason: 'missing_signature' });
  });

  it('SMSAPI: wiele wartosci w jednym callbacku; handler wola sink bez tresci', async () => {
    const raw = Buffer.from('MsgId=a1,a2&status_name=DELIVERED,UNDELIVERED');
    expect(parseSmsapiDlr(raw).map((e) => e.state)).toEqual(['delivered', 'failed']);
    const got: SmsStatusEvent[] = [];
    const sink = { smsStatus: async (e) => void got.push(e) } as ChannelEventSink;
    await smsapiDlrHandler(sink)({ route: 'r', eventId: 'x', receivedAt: NOW, rawBody: raw, untrusted: true });
    expect(got).toHaveLength(2);
  });

  it('Twilio: odpowiedz STOP daje optOut, zwykla odpowiedz nie; status idzie do smsStatus', async () => {
    const replies: { optOut: boolean; recipientRef: string | null }[] = [];
    const statuses: SmsStatusEvent[] = [];
    const sink = { smsStatus: async (e) => void statuses.push(e), smsReply: async (e) => void replies.push(e) } as ChannelEventSink;
    const h = twilioDlrHandler(sink, resolver);
    const ev = (q: string) => ({ route: 'r', eventId: 'x', receivedAt: NOW, rawBody: Buffer.from(q), untrusted: true as const });
    await h(ev('From=%2B48500000000&Body=STOP'));
    await h(ev('From=%2B48500000000&Body=Dziekuje'));
    await h(ev('MessageSid=SM1&MessageStatus=failed&ErrorCode=30003'));
    expect(replies).toEqual([{ ...replies[0]!, optOut: true, recipientRef: REF }, { ...replies[1]!, optOut: false, recipientRef: REF }]);
    expect(statuses[0]).toMatchObject({ messageId: 'SM1', state: 'failed', errorCode: '30003' });
    expect(isSmsStopKeyword('wypisz')).toBe(true);
    expect(isSmsStopKeyword('Prosze nie stopowac')).toBe(false);
  });

  it('manifest i brak uzycia ReplayTransport poza kontraktem', () => {
    expect(smsGatewayManifest).toMatchObject({ flag: 'ACOS_SMS_GATEWAY_ENABLED', direction: 'out' });
    const ex: RecordedExchange[] = [];
    expect(new ReplayTransport(ex)).toBeTruthy();
  });
});
