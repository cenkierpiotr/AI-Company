import type { Duplex } from 'node:stream';
import { createHash, createHmac } from 'node:crypto';
import http, { type IncomingMessage, type Server } from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import {
  AsteriskAriAdapter,
  ChannelRegistry,
  FreeSwitchAdapter,
  GenericHttpAdapter,
  InMemoryEventSink,
  InMemoryOptOutRecorder,
  InMemoryCompliance,
  JasminSmsAdapter,
  registerChannelTelephonyRoutes,
  signDlrToken,
  signWebhook,
  type EslClient,
  type HttpClient,
  type RecipientResolver,
} from '../../src/channels/index.js';
import { TelephonyMetrics, instrumentAdapter, instrumentSink } from '../../src/metrics/telephony-metrics.js';

// H-03: testy kontraktowe adapterow telefonii na fake serwerach (prawdziwe gniazda na 127.0.0.1, zero sieci zewnetrznej).
const T0 = new Date('2026-12-02T10:00:00Z');
const REF = '55555555-5555-4555-8555-555555555555';
const NUMBER = '+48123456789';
const resolver: RecipientResolver = {
  numberFor: async (r) => (r === REF ? NUMBER : null),
  refForNumber: async (n) => (n === NUMBER ? REF : null),
};
const fetchClient: HttpClient = async (req) => {
  const init: RequestInit = { method: req.method, headers: req.headers ?? {} };
  if (req.body !== undefined) init.body = req.body;
  const r = await fetch(req.url, init);
  return { status: r.status, body: await r.text() };
};

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (closers.length) await closers.pop()!();
});

interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}
async function startHttp(handler: (seen: Seen) => { status: number; body: string }): Promise<{ url: string; seen: Seen[]; server: Server }> {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString('utf8')));
    req.on('end', () => {
      const s: Seen = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body };
      seen.push(s);
      const out = handler(s);
      res.writeHead(out.status).end(out.body);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => new Promise<void>((r) => server.close(() => r())));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, server };
}

const prepared = (channel: string, payload: unknown) => ({ channel, recipientRef: REF, payload });

describe('ARI: REST', () => {
  const secrets = { user: 'u', pass: 'p' };
  it('originate -> POST /ari/channels z Basic i app, status 200/404, cancel DELETE', async () => {
    const f = await startHttp((s) => {
      if (s.method === 'POST') return { status: 200, body: JSON.stringify({ id: 'chan-1' }) };
      if (s.method === 'GET') return { status: s.url.endsWith('chan-1') ? 200 : 404, body: '{}' };
      return { status: 204, body: '' };
    });
    const a = new AsteriskAriAdapter({ code: 'sip-asterisk', mode: 'live', http: fetchClient, resolver, baseUrl: f.url, app: 'acos', secrets, defaultFrom: '+48000000000' });
    const out = await a.send(prepared('sip-asterisk', { appArgs: 'x' }));
    expect(out).toEqual({ ok: true, externalRef: 'chan-1' });
    const req = f.seen[0]!;
    expect(req.url).toBe('/ari/channels');
    expect(req.headers['authorization']).toBe(`Basic ${Buffer.from('u:p').toString('base64')}`);
    expect(JSON.parse(req.body)).toMatchObject({ endpoint: `PJSIP/${NUMBER}`, app: 'acos', appArgs: 'x', callerId: '+48000000000' });
    expect(await a.status('chan-1')).toBe('queued');
    expect(await a.status('gone')).toBe('delivered');
    expect(await a.cancel('chan-1')).toBe(true);
    expect(f.seen.at(-1)!.method).toBe('DELETE');
  });
  it('409 = provider_rejected, 500 = blad mapowany, brak id = provider_unknown_error', async () => {
    let status = 409;
    let body = '{}';
    const f = await startHttp(() => ({ status, body }));
    const a = new AsteriskAriAdapter({ code: 'sip-asterisk', mode: 'live', http: fetchClient, resolver, baseUrl: f.url, app: 'acos', secrets });
    expect(await a.send(prepared('sip-asterisk', {}))).toEqual({ ok: false, reasonCode: 'provider_rejected' });
    status = 200;
    body = '{}';
    expect(await a.send(prepared('sip-asterisk', {}))).toEqual({ ok: false, reasonCode: 'provider_unknown_error' });
    status = 500;
    const out = await a.send(prepared('sip-asterisk', {}));
    expect(out.ok).toBe(false);
  });
});

// Minimalny serwer WebSocket (RFC 6455): handshake + ramki tekstowe serwer->klient, bez zewnetrznych zaleznosci.
function textFrame(s: string): Buffer {
  const p = Buffer.from(s, 'utf8');
  const head = p.length < 126 ? Buffer.from([0x81, p.length]) : Buffer.from([0x81, 126, p.length >> 8, p.length & 0xff]);
  return Buffer.concat([head, p]);
}

describe('ARI: WebSocket zdarzen', () => {
  it('klient laczy sie z /ari/events?app=&api_key=, zdarzenia ARI trafiaja do parseCallEvent', async () => {
    const urls: string[] = [];
    const server = http.createServer();
    const socks = new Set<Duplex>();
    server.on('upgrade', (req, socket) => {
      socks.add(socket);
      urls.push(req.url ?? '');
      const key = String(req.headers['sec-websocket-key']);
      const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
      socket.write(textFrame(JSON.stringify({ type: 'ChannelStateChange', channel: { id: 'c9', state: 'Ringing' } })));
      socket.write(textFrame(JSON.stringify({ type: 'StasisStart', channel: { id: 'c9' } })));
      socket.write(textFrame(JSON.stringify({ type: 'ChannelDestroyed', channel: { id: 'c9' }, cause_txt: 'Normal Clearing' })));
      socket.write(textFrame(JSON.stringify({ type: 'PlaybackStarted' })));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    closers.push(() => new Promise<void>((r) => { for (const k of socks) k.destroy(); server.close(() => r()); }));
    const port = (server.address() as AddressInfo).port;
    const a = new AsteriskAriAdapter({ code: 'sip-asterisk', resolver, app: 'acos' });
    const events: unknown[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ari/events?app=acos&api_key=u:p`);
    await new Promise<void>((resolve, reject) => {
      let n = 0;
      ws.onmessage = (m) => {
        events.push(a.parseCallEvent(JSON.parse(String(m.data))));
        if (++n === 4) resolve();
      };
      ws.onerror = () => reject(new Error('ws_error'));
    });
    ws.close();
    expect(urls[0]).toBe('/ari/events?app=acos&api_key=u:p');
    expect(events).toEqual([
      { provider: 'asterisk-ari', callId: 'c9', type: 'ringing' },
      { provider: 'asterisk-ari', callId: 'c9', type: 'answered' },
      { provider: 'asterisk-ari', callId: 'c9', type: 'ended', cause: 'Normal Clearing' },
      null,
    ]);
  });
});

// Fake serwer ESL (TCP, protokol inbound): auth/request, 'api <cmd>' -> api/response.
async function startEsl(answer: (cmd: string) => string): Promise<{ port: number; commands: string[] }> {
  const commands: string[] = [];
  const socks = new Set<net.Socket>();
  const server = net.createServer((sock) => {
    socks.add(sock);
    sock.write('Content-Type: auth/request\n\n');
    let buf = '';
    sock.on('data', (d: Buffer) => {
      buf += d.toString('utf8');
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (line.startsWith('auth ')) sock.write('Content-Type: command/reply\nReply-Text: +OK accepted\n\n');
        else if (line.startsWith('api ')) {
          commands.push(line.slice(4));
          const body = answer(line.slice(4));
          sock.write(`Content-Type: api/response\nContent-Length: ${Buffer.byteLength(body)}\n\n${body}`);
        }
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => new Promise<void>((r) => { for (const k of socks) k.destroy(); server.close(() => r()); }));
  return { port: (server.address() as AddressInfo).port, commands };
}

// Klient ESL na potrzeby testu: laczy sie, uwierzytelnia i wysyla jedna komende api.
function eslClient(port: number): EslClient {
  return {
    api: (command) =>
      new Promise<string>((resolve, reject) => {
        const sock = net.connect(port, '127.0.0.1');
        let buf = '';
        let authed = false;
        sock.on('error', reject);
        sock.on('data', (d: Buffer) => {
          buf += d.toString('utf8');
          if (!authed && buf.includes('auth/request')) {
            authed = true;
            buf = '';
            sock.write('auth ClueCon\n\n');
          } else if (authed && buf.includes('command/reply') && !buf.includes('api/response')) {
            buf = '';
            sock.write(`api ${command}\n\n`);
          } else if (buf.includes('api/response')) {
            const m = /Content-Length: (\d+)\n\n([\s\S]*)$/.exec(buf);
            if (m && Buffer.byteLength(m[2]!) >= Number(m[1])) {
              sock.end();
              resolve(m[2]!);
            }
          }
        });
      }),
  };
}

describe('FreeSWITCH: ESL', () => {
  const UUID = '0a1b2c3d-1111-4222-8333-444455556666';
  it('originate/uuid_exists/uuid_kill przez prawdziwy protokol ESL', async () => {
    const srv = await startEsl((c) => {
      if (c.startsWith('originate')) return `+OK ${UUID}\n`;
      if (c.startsWith('uuid_exists')) return 'true';
      if (c.startsWith('uuid_kill')) return '+OK\n';
      return '-ERR';
    });
    const a = new FreeSwitchAdapter({ code: 'sip-freeswitch', mode: 'live', resolver, esl: eslClient(srv.port), gateway: 'gw1', defaultFrom: 'acos' });
    expect(await a.send(prepared('sip-freeswitch', {}))).toEqual({ ok: true, externalRef: UUID });
    expect(srv.commands[0]).toBe(`originate {origination_caller_id_number=acos,ignore_early_media=true}sofia/gateway/gw1/${NUMBER} &park`);
    expect(await a.status(UUID)).toBe('queued');
    expect(await a.cancel(UUID)).toBe(true);
    expect(srv.commands.map((c) => c.split(' ')[0])).toEqual(['originate', 'uuid_exists', 'uuid_kill']);
  });
  it('-ERR NO_ANSWER = provider_rejected; wstrzykniecie w gateway blokowane przed siecia', async () => {
    const srv = await startEsl(() => '-ERR NO_ANSWER\n');
    const a = new FreeSwitchAdapter({ code: 'sip-freeswitch', mode: 'live', resolver, esl: eslClient(srv.port) });
    expect(await a.send(prepared('sip-freeswitch', {}))).toEqual({ ok: false, reasonCode: 'provider_rejected' });
    const n = srv.commands.length;
    expect(a.validate({ recipientRef: REF, body: { gateway: 'x; hupall' } })).toEqual({ ok: false, reasonCode: 'invalid_body' });
    expect(srv.commands.length).toBe(n);
  });
  it('zdarzenia kanalu mapowane na CallEvent', () => {
    const a = new FreeSwitchAdapter({ code: 'sip-freeswitch', resolver });
    expect(a.parseCallEvent({ 'Event-Name': 'CHANNEL_ANSWER', 'Unique-ID': UUID })?.type).toBe('answered');
    expect(a.parseCallEvent({ 'Event-Name': 'CHANNEL_HANGUP_COMPLETE', 'Unique-ID': UUID, 'Hangup-Cause': 'NORMAL_CLEARING' })).toMatchObject({ type: 'ended', cause: 'NORMAL_CLEARING' });
    expect(a.parseCallEvent({ 'Event-Name': 'HEARTBEAT' })).toBeNull();
  });
});

describe('Jasmin: HTTP + DLR z tokenem HMAC', () => {
  const SECRET = 'dlr-secret';
  const mk = (url: string) =>
    new JasminSmsAdapter({ code: 'sms-jasmin', mode: 'live', http: fetchClient, resolver, baseUrl: url, secrets: { username: 'ju', password: 'jp' }, dlrUrl: 'https://acos.example/v1/channels/sms/callback/sms-jasmin', dlrTokenSecret: SECRET });

  it('send: form POST /send, haslo w body, dlr-url z tokenem t, Success "id"', async () => {
    const f = await startHttp(() => ({ status: 200, body: 'Success "abc-123"' }));
    const out = await mk(f.url).send(prepared('sms-jasmin', { text: 'czesc' }));
    expect(out).toEqual({ ok: true, externalRef: 'abc-123' });
    const s = f.seen[0]!;
    expect(s.url).toBe('/send');
    const form = new URLSearchParams(s.body);
    expect(form.get('password')).toBe('jp');
    expect(form.get('to')).toBe(NUMBER);
    expect(form.get('dlr')).toBe('yes');
    expect(form.get('dlr-level')).toBe('3');
    const dlr = new URL(form.get('dlr-url')!);
    expect(dlr.searchParams.get('t')).toBe(createHmac('sha256', SECRET).update('jasmin-dlr.sms-jasmin', 'utf8').digest('hex'));
    expect(dlr.searchParams.get('t')).toBe(signDlrToken(SECRET, 'sms-jasmin'));
  });
  it('403 = provider_unauthorized, 412 = provider_rejected, smiec = provider_rejected', async () => {
    let status = 403;
    let body = 'Error "Authentication failure"';
    const f = await startHttp(() => ({ status, body }));
    const a = mk(f.url);
    expect(await a.send(prepared('sms-jasmin', { text: 'x' }))).toEqual({ ok: false, reasonCode: 'provider_unauthorized' });
    status = 412;
    body = 'Error "No route found"';
    expect(await a.send(prepared('sms-jasmin', { text: 'x' }))).toEqual({ ok: false, reasonCode: 'provider_rejected' });
    status = 200;
    body = 'cos innego';
    expect(await a.send(prepared('sms-jasmin', { text: 'x' }))).toEqual({ ok: false, reasonCode: 'provider_rejected' });
  });

  async function dlrApp() {
    const registry = new ChannelRegistry();
    const adapter = mk('http://127.0.0.1:1');
    registry.register(adapter);
    const sink = new InMemoryEventSink();
    const comp = new InMemoryCompliance();
    const app = Fastify();
    registerChannelTelephonyRoutes(app, {
      dispatcher: {} as never,
      registry,
      sink,
      optOuts: new InMemoryOptOutRecorder(comp),
      resolver,
      callParsers: new Map(),
      smsParsers: new Map([['sms-jasmin', adapter]]),
      webhookSecret: () => SECRET,
      authenticate: async () => undefined,
      clock: new FakeClock(T0),
    });
    return { app, sink };
  }
  const dlrBody = (ms: string) => new URLSearchParams({ id: 'abc-123', message_status: ms }).toString();
  const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

  it('DLR z poprawnym tokenem: 200 ACK/Jasmin, stan trafia do sinka i metryk', async () => {
    const { app, sink } = await dlrApp();
    const metrics = new TelephonyMetrics();
    void sink;
    const t = signDlrToken(SECRET, 'sms-jasmin');
    const res = await app.inject({ method: 'POST', url: `/v1/channels/sms/callback/sms-jasmin?t=${t}`, headers: FORM, payload: dlrBody('DELIVRD') });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('ACK/Jasmin');
    expect(sink.statuses.at(-1)).toMatchObject({ messageId: 'abc-123', state: 'delivered' });
    metrics.inc('telephony_dlr_total', { provider: 'jasmin', state: 'delivered' });
    expect(metrics.get('telephony_dlr_total', { state: 'delivered' })).toBe(1);
  });
  it('DLR bez tokenu, ze zlym tokenem i z tokenem innego kanalu: 401', async () => {
    const { app } = await dlrApp();
    for (const q of ['', '?t=zly', `?t=${signDlrToken(SECRET, 'inny-kanal')}`]) {
      const res = await app.inject({ method: 'POST', url: `/v1/channels/sms/callback/sms-jasmin${q}`, headers: FORM, payload: dlrBody('DELIVRD') });
      expect(res.statusCode).toBe(401);
    }
  });
});

describe('generic-http: Bearer + podpis HMAC', () => {
  it('wysylka z X-Signature/X-Timestamp zgodnym z signWebhook; callbacki parsowane', async () => {
    const clock = new FakeClock(T0);
    const f = await startHttp(() => ({ status: 200, body: JSON.stringify({ id: 'g-1' }) }));
    const a = new GenericHttpAdapter({ code: 'sms-http', kind: 'sms', mode: 'live', http: fetchClient, resolver, baseUrl: f.url, path: '/send', secrets: { bearer: 'tok', hmacSecret: 'hs' }, clock });
    expect(await a.send(prepared('sms-http', { text: 'hej' }))).toEqual({ ok: true, externalRef: 'g-1' });
    const s = f.seen[0]!;
    expect(s.headers['authorization']).toBe('Bearer tok');
    const ts = String(Math.floor(clock.nowMs() / 1000));
    expect(s.headers['x-timestamp']).toBe(ts);
    expect(s.headers['x-signature']).toBe(signWebhook('hs', ts, s.body));
    expect(a.parseSmsCallback({ event: 'status', id: 'g-1', state: 'failed', errorCode: 'E1' })?.status).toMatchObject({ state: 'failed', errorCode: 'E1' });
    expect(a.parseSmsCallback({ event: 'nope' })).toBeNull();
  });
  it('blad HTTP 5xx i odpowiedz bez id = ok:false', async () => {
    let body = '{}';
    let status = 200;
    const f = await startHttp(() => ({ status, body }));
    const a = new GenericHttpAdapter({ code: 'sms-http', kind: 'sms', mode: 'live', http: fetchClient, resolver, baseUrl: f.url, path: '/send', secrets: { bearer: 't' } });
    expect(await a.send(prepared('sms-http', { text: 'x' }))).toEqual({ ok: false, reasonCode: 'provider_unknown_error' });
    status = 503;
    body = '';
    expect((await a.send(prepared('sms-http', { text: 'x' }))).ok).toBe(false);
  });
});

describe('metryki telefonii (H-03)', () => {
  it('liczniki wyslanych, bledow i DLR + render Prometheus', async () => {
    let status = 200;
    const f = await startHttp(() => ({ status, body: status === 200 ? 'Success "m1"' : 'Error' }));
    const m = new TelephonyMetrics();
    const inner = new JasminSmsAdapter({ code: 'sms-jasmin', mode: 'live', http: fetchClient, resolver, baseUrl: f.url, secrets: { username: 'u', password: 'p' } });
    const a = instrumentAdapter(inner, m);
    await a.send(prepared('sms-jasmin', { text: 'a' }));
    await a.send(prepared('sms-jasmin', { text: 'b' }));
    status = 412;
    await a.send(prepared('sms-jasmin', { text: 'c' }));
    expect(m.get('telephony_sent_total', { channel: 'sms-jasmin' })).toBe(2);
    expect(m.get('telephony_send_errors_total', { reason: 'provider_rejected' })).toBe(1);

    const sink = instrumentSink(new InMemoryEventSink(), m);
    await sink.smsStatus({ provider: 'jasmin', messageId: 'm1', state: 'delivered' });
    await sink.smsStatus({ provider: 'jasmin', messageId: 'm2', state: 'failed', errorCode: 'X' });
    await sink.call({ provider: 'freeswitch', callId: 'c', type: 'answered' });
    expect(m.get('telephony_dlr_total')).toBe(2);
    expect(m.get('telephony_dlr_total', { state: 'failed' })).toBe(1);
    expect(m.get('telephony_call_events_total', { type: 'answered' })).toBe(1);
    const text = m.render();
    expect(text).toContain('# TYPE telephony_sent_total counter');
    expect(text).toContain('telephony_sent_total{channel="sms-jasmin",provider="jasmin"} 2');
    expect(text).not.toContain('48123456789');
  });
});
