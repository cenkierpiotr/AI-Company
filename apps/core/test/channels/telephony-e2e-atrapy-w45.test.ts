import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as createTlsServer, type Server } from 'node:tls';
import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import {
  ChannelDispatcher,
  ChannelRegistry,
  ComplianceGate,
  InMemoryChannelModes,
  InMemoryCompliance,
  InMemoryDispatchStore,
  InMemoryDraftContentStore,
  InMemoryEventSink,
  InMemoryOptOutRecorder,
  JasminSmsAdapter,
  registerChannelTelephonyRoutes,
  registerTelephonyAdapters,
  signWebhook,
  type RecipientResolver,
} from '../../src/channels/index.js';
import { createSafeHttpClient, parseCidrAllowlist, parseHostAllowlist, signDlrBody, signDlrToken, ssrfPolicyFromEnv, type PinnedFetch } from '../../src/channels/telephony/security.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';

// Fala 45 pkt 3: telefonia end-to-end na atrapach (ESL z TLS, Jasmin, dostawca DLR), bez sieci zewnetrznej i bez bazy.
const REF = '44444444-4444-4444-8444-444444444444';
const AGENT = '11111111-1111-4111-8111-111111111111';
const ACTOR = { kind: 'human', id: '22222222-2222-4222-8222-222222222222' } as const;
const ESL_PASS = 'e2e-esl-pass';
const WH_SECRET = 'e2e-webhook-secret';
const CALL_UUID = '0a1b2c3d-1111-4222-8333-444455556666';
const T0 = new Date('2026-12-01T12:00:00Z'); // 13:00 Warszawa
const resolver: RecipientResolver = {
  numberFor: async (r) => (r === REF ? '+48600100200' : null),
  refForNumber: async (n) => (n === '+48600100200' ? REF : null),
};

let dir = '';
let cert: Buffer;
let key: Buffer;
const servers: Server[] = [];
const eslCommands: string[] = [];

function mkCert(name: string): { cert: Buffer; key: Buffer; file: string } {
  const k = join(dir, `${name}.key`);
  const c = join(dir, `${name}.crt`);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', k, '-out', c, '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
  return { cert: readFileSync(c), key: readFileSync(k), file: c };
}

// Atrapa FreeSWITCH ESL z TLS: auth, potem originate => '+OK <uuid>'.
async function eslTlsFake(c: Buffer, k: Buffer): Promise<number> {
  const srv = createTlsServer({ cert: c, key: k }, (sock) => {
    sock.on('error', () => undefined);
    sock.write('Content-Type: auth/request\n\n');
    let buf = '';
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (line === `auth ${ESL_PASS}`) sock.write('Content-Type: command/reply\nReply-Text: +OK accepted\n\n');
        else if (line.startsWith('api ')) {
          eslCommands.push(line);
          const body = `+OK ${CALL_UUID}\n`;
          sock.write(`Content-Type: api/response\nContent-Length: ${Buffer.byteLength(body)}\n\n${body}`);
        }
      }
    });
  });
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return (srv.address() as { port: number }).port;
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'tel-e2e-'));
  ({ cert, key } = mkCert('a'));
});
afterAll(() => {
  for (const s of servers) s.close();
  rmSync(dir, { recursive: true, force: true });
});

// Atrapa Jasmin (pinnedFetch): zapamietuje zadania /send i odpowiada 'Success "<id>"'.
interface JasminFake {
  pinned: PinnedFetch;
  sends: Array<{ address: string; form: URLSearchParams }>;
}
function jasminFake(): JasminFake {
  const sends: JasminFake['sends'] = [];
  const pinned: PinnedFetch = async (_url, init, address) => {
    sends.push({ address, form: new URLSearchParams(String(init.body ?? '')) });
    return new Response('Success "jas-msg-1"', { status: 200 });
  };
  return { pinned, sends };
}

async function build(opts: { env: Record<string, string>; resolverIps?: () => string[]; dlrRequireSignature?: boolean; jasmin?: JasminFake }) {
  const clock = new FakeClock(T0);
  const sipRegistry = new ChannelRegistry();
  const wiring = registerTelephonyAdapters(sipRegistry, resolver, opts.env, clock);
  const jf = opts.jasmin ?? jasminFake();
  const policy = ssrfPolicyFromEnv({ NODE_ENV: 'production', ...(opts.env['ACOS_TELEPHONY_ALLOW_CIDRS'] ? { ACOS_TELEPHONY_ALLOW_CIDRS: opts.env['ACOS_TELEPHONY_ALLOW_CIDRS'] } : {}) });
  const http = createSafeHttpClient(parseHostAllowlist('jasmin.example.com'), (async () => {
    throw new Error('niepinowany fetch nie moze byc uzyty');
  }) as typeof fetch, policy, { resolver: async () => (opts.resolverIps ? opts.resolverIps() : ['93.184.216.34']), pinnedFetch: jf.pinned });
  const jasmin = new JasminSmsAdapter({
    code: 'sms-jasmin',
    mode: 'live',
    resolver,
    http,
    baseUrl: 'https://jasmin.example.com',
    secrets: { username: 'u', password: 'p' },
    dlrUrl: 'https://acos.example.com/v1/channels/sms/callback/sms-jasmin',
    dlrTokenSecret: WH_SECRET,
  });
  const registry = new ChannelRegistry();
  registry.register(sipRegistry.get('sip-freeswitch')!);
  registry.register(jasmin);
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
    smsParsers: new Map([['sms-jasmin', jasmin]]),
    webhookSecret: () => WH_SECRET,
    authenticate: async () => ACTOR,
    clock,
    ...(opts.dlrRequireSignature !== undefined ? { dlrRequireSignature: opts.dlrRequireSignature } : {}),
  });
  const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json' }, payload: JSON.stringify(payload) });
  return { app, clock, comp, modes, sink, jf, post };
}

const sms = { channel: 'sms-jasmin', agentId: AGENT, recipientRef: REF, body: { text: 'czesc' }, aiLabeled: true, recipientTz: 'Europe/Warsaw' };
const c2c = { channel: 'sip-freeswitch', agentId: AGENT, recipientRef: REF, body: {}, aiLabeled: true, recipientTz: 'Europe/Warsaw' };
const DLR_PATH = '/v1/channels/sms/callback/sms-jasmin';
const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

function sipEnv(port: number, caFile?: string): Record<string, string> {
  return {
    ACOS_TELEPHONY_MODE: 'live',
    ACOS_TELEPHONY_ALLOWED_HOSTS: `127.0.0.1:${port}`,
    ACOS_FS_ESL_ENABLED: '1',
    ACOS_FS_ESL_HOST: '127.0.0.1',
    ACOS_FS_ESL_PORT: String(port),
    ACOS_FS_ESL_PASS: ESL_PASS,
    ACOS_FS_ESL_TLS: '1',
    ...(caFile ? { ACOS_FS_ESL_TLS_CA: caFile } : {}),
  };
}

describe('SIP: draft i live przez ESL z TLS', () => {
  it('draft domyslnie: zero polaczenia ESL; live: originate po TLS z zaufanym CA, potem zdarzenie HMAC i replay', async () => {
    const port = await eslTlsFake(cert, key);
    writeFileSync(join(dir, 'ca-ok.pem'), cert);
    const t = await build({ env: sipEnv(port, join(dir, 'ca-ok.pem')) });
    eslCommands.length = 0;
    const draft = await t.post('/v1/channels/sip/click-to-call', c2c);
    expect(draft.statusCode).toBe(202);
    expect(draft.json()).toMatchObject({ status: 'draft' });
    expect(eslCommands).toHaveLength(0);

    t.modes.modes.set('sip-freeswitch', 'execute');
    t.comp.consents.add(`sip-freeswitch|${REF}`);
    const live = await t.post('/v1/channels/sip/click-to-call', { ...c2c, execute: true, approvalId: 'ap-1' });
    expect(live.statusCode).toBe(202);
    expect(live.json()).toMatchObject({ status: 'sent' });
    expect(eslCommands).toHaveLength(1);
    expect(eslCommands[0]).toMatch(/^api originate \{origination_caller_id_number=acos,ignore_early_media=true\}sofia\/gateway\/default\/\+48600100200 &park$/);

    // Zdarzenie FreeSWITCH (HMAC) i jego powtorka (replay w oknie tolerancji).
    const body = JSON.stringify({ 'Event-Name': 'CHANNEL_ANSWER', 'Unique-ID': CALL_UUID });
    const ts = String(Math.floor(t.clock.nowMs() / 1000));
    const headers = { 'content-type': 'application/json', 'x-acos-timestamp': ts, 'x-acos-signature': signWebhook(WH_SECRET, ts, body) };
    const url = '/v1/channels/sip/events/sip-freeswitch';
    expect((await t.app.inject({ method: 'POST', url, headers, payload: body })).statusCode).toBe(202);
    const again = await t.app.inject({ method: 'POST', url, headers, payload: body });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ duplicate: true });
    expect(t.sink.calls).toEqual([{ provider: 'freeswitch', callId: CALL_UUID, type: 'answered' }]);
    // Zly podpis i ten sam znacznik czasu: 401, nic nie trafia do ujscia.
    const bad = await t.app.inject({ method: 'POST', url, headers: { ...headers, 'x-acos-signature': signWebhook('inny', ts, body) }, payload: body });
    expect(bad.statusCode).toBe(401);
    expect(t.sink.calls).toHaveLength(1);
  });

  it('niezaufany certyfikat ESL (brak CA): live konczy sie bledem adaptera, bez wyslania komendy', async () => {
    const port = await eslTlsFake(cert, key);
    const t = await build({ env: sipEnv(port) });
    eslCommands.length = 0;
    t.modes.modes.set('sip-freeswitch', 'execute');
    t.comp.consents.add(`sip-freeswitch|${REF}`);
    const r = await t.post('/v1/channels/sip/click-to-call', { ...c2c, execute: true, approvalId: 'ap-1' });
    expect(r.statusCode).toBe(502);
    expect(r.json()).toMatchObject({ reasonCode: 'adapter_error' });
    expect(eslCommands).toHaveLength(0);
  });

  it('certyfikat innego CA odrzucony', async () => {
    const other = mkCert('b');
    const port = await eslTlsFake(cert, key);
    const t = await build({ env: sipEnv(port, other.file) });
    t.modes.modes.set('sip-freeswitch', 'execute');
    t.comp.consents.add(`sip-freeswitch|${REF}`);
    const r = await t.post('/v1/channels/sip/click-to-call', { ...c2c, execute: true, approvalId: 'ap-1' });
    expect(r.statusCode).toBe(502);
    expect(eslCommands).toHaveLength(0);
  });
});

describe('SMS Jasmin: draft, live i DLR (atrapa dostawcy)', () => {
  const jasminEnv = {};

  async function liveSend(t: Awaited<ReturnType<typeof build>>) {
    t.modes.modes.set('sms-jasmin', 'execute');
    t.comp.consents.add(`sms-jasmin|${REF}`);
    return t.post('/v1/channels/sms/send', { ...sms, execute: true, approvalId: 'ap-1' });
  }
  // Dostawca DLR: bierze dlr-url z zadania /send i wysyla callback dokladnie tak, jak zrobilby Jasmin.
  const dlrUrlFrom = (t: Awaited<ReturnType<typeof build>>): { path: string; token: string } => {
    const u = new URL(t.jf.sends[0]!.form.get('dlr-url')!);
    return { path: u.pathname, token: u.searchParams.get('t')! };
  };

  it('draft: Jasmin nie dostaje zadania; live: /send z dlr-url z tokenem, DLR delivered trafia do ujscia z ACK/Jasmin', async () => {
    const t = await build({ env: jasminEnv });
    const d = await t.post('/v1/channels/sms/send', sms);
    expect(d.json()).toMatchObject({ status: 'draft' });
    expect(t.jf.sends).toHaveLength(0);

    const r = await liveSend(t);
    expect(r.json()).toMatchObject({ status: 'sent' });
    expect(t.jf.sends).toHaveLength(1);
    expect(t.jf.sends[0]!.address).toBe('93.184.216.34'); // polaczenie przypiete do zwalidowanego IP
    expect(t.jf.sends[0]!.form.get('dlr-level')).toBe('3');
    const { path, token } = dlrUrlFrom(t);
    expect(token).toBe(signDlrToken(WH_SECRET, 'sms-jasmin'));

    const dlr = await t.app.inject({ method: 'POST', url: `${path}?t=${token}`, headers: FORM, payload: 'id=jas-msg-1&message_status=DELIVRD' });
    expect(dlr.statusCode).toBe(200);
    expect(dlr.body).toBe('ACK/Jasmin');
    expect(t.sink.statuses).toEqual([{ provider: 'jasmin', messageId: 'jas-msg-1', state: 'delivered' }]);
  });

  it('DLR: zly token 401, brak tokenu 401, token innego kanalu 401', async () => {
    const t = await build({ env: jasminEnv });
    const payload = 'id=jas-msg-1&message_status=DELIVRD';
    for (const q of [`?t=${'0'.repeat(64)}`, '', `?t=${signDlrToken(WH_SECRET, 'sms-inny')}`, '?t=zz']) {
      const r = await t.app.inject({ method: 'POST', url: `${DLR_PATH}${q}`, headers: FORM, payload });
      expect(r.statusCode).toBe(401);
    }
    expect(t.sink.statuses).toHaveLength(0);
  });

  it('DLR: poprawny podpis HMAC, zly podpis, podpis po zmianie body, zbyt stary znacznik czasu', async () => {
    const t = await build({ env: jasminEnv, dlrRequireSignature: true });
    const ts = String(t.clock.nowMs());
    const sig = (body: string, at = ts) => ({ ...FORM, 'x-acos-dlr-timestamp': at, 'x-acos-dlr-signature': signDlrBody(WH_SECRET, at, body) });
    const ok = 'id=m1&message_status=DELIVRD';
    expect((await t.app.inject({ method: 'POST', url: DLR_PATH, headers: sig(ok), payload: ok })).statusCode).toBe(200);
    // Podpis policzony dla innego body.
    expect((await t.app.inject({ method: 'POST', url: DLR_PATH, headers: sig(ok), payload: 'id=m2&message_status=DELIVRD' })).statusCode).toBe(401);
    // Sam token przy wymuszonym podpisie.
    expect((await t.app.inject({ method: 'POST', url: `${DLR_PATH}?t=${signDlrToken(WH_SECRET, 'sms-jasmin')}`, headers: FORM, payload: ok })).statusCode).toBe(401);
    // Poprawny podpis, ale znacznik sprzed godziny.
    const old = String(t.clock.nowMs() - 3_600_000);
    const stale = await t.app.inject({ method: 'POST', url: DLR_PATH, headers: sig('id=m3&message_status=DELIVRD', old), payload: 'id=m3&message_status=DELIVRD' });
    expect(stale.statusCode).toBe(401);
    expect(stale.json()).toEqual({ error: 'timestamp_out_of_window' });
    expect(t.sink.statuses.map((s) => s.messageId)).toEqual(['m1']);
  });

  it('DLR replay: druga identyczna dostawa nie dubluje zdarzenia i nadal odpowiada ACK/Jasmin (inaczej Jasmin ponawia w nieskonczonosc)', async () => {
    const t = await build({ env: jasminEnv });
    const url = `${DLR_PATH}?t=${signDlrToken(WH_SECRET, 'sms-jasmin')}`;
    const payload = 'id=jas-msg-1&message_status=DELIVRD';
    const a = await t.app.inject({ method: 'POST', url, headers: FORM, payload });
    const b = await t.app.inject({ method: 'POST', url, headers: FORM, payload });
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(a.body).toBe('ACK/Jasmin');
    expect(b.body).toBe('ACK/Jasmin');
    expect(t.sink.statuses).toHaveLength(1);
    // Po uplywie TTL (10 min) ta sama tresc jest przyjmowana ponownie.
    t.clock.advance(11 * 60_000);
    const c = await t.app.inject({ method: 'POST', url, headers: FORM, payload });
    expect(c.body).toBe('ACK/Jasmin');
    expect(t.sink.statuses).toHaveLength(2);
  });

  it('odpowiedz STOP przez DLR/MO: wypisanie obowiazuje od razu i blokuje kolejny live', async () => {
    const t = await build({ env: jasminEnv });
    const url = `${DLR_PATH}?t=${signDlrToken(WH_SECRET, 'sms-jasmin')}`;
    const r = await t.app.inject({ method: 'POST', url, headers: FORM, payload: 'from=%2B48600100200&content=Stop' });
    expect(r.statusCode).toBe(200);
    expect(t.sink.replies).toEqual([{ provider: 'jasmin', from: '+48600100200', recipientRef: REF, optOut: true }]);
    const blocked = await liveSend(t);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json()).toMatchObject({ reasonCode: 'recipient_opted_out' });
    expect(t.jf.sends).toHaveLength(0);
  });
});

describe('SMS live: rebinding DNS i allowlista CIDR', () => {
  it('rebinding: pierwsze rozwiazanie publiczne, drugie prywatne/metadane => drugie /send odrzucone, Jasmin dostaje jedno zadanie', async () => {
    const answers = [['93.184.216.34'], ['10.0.0.5'], ['93.184.216.34', '169.254.169.254']];
    let i = 0;
    const t = await build({ env: {}, resolverIps: () => answers[Math.min(i++, answers.length - 1)]! });
    t.modes.modes.set('sms-jasmin', 'execute');
    t.comp.consents.add(`sms-jasmin|${REF}`);
    const send = () => t.post('/v1/channels/sms/send', { ...sms, execute: true, approvalId: 'ap-1' });
    expect((await send()).json()).toMatchObject({ status: 'sent' });
    for (let n = 0; n < 2; n++) {
      const r = await send();
      expect(r.statusCode).toBe(502);
      expect(r.json()).toMatchObject({ reasonCode: 'adapter_error' });
    }
    expect(t.jf.sends).toHaveLength(1);
  });

  it('allowlista CIDR: CGNAT (VPN) domyslnie zablokowany, dozwolony tylko w zadeklarowanym zakresie, metadane 100.100.100.200 tylko wpisem /32', async () => {
    const tryIp = async (ip: string, cidrs?: string) => {
      const t = await build({ env: cidrs ? { ACOS_TELEPHONY_ALLOW_CIDRS: cidrs } : {}, resolverIps: () => [ip] });
      t.modes.modes.set('sms-jasmin', 'execute');
      t.comp.consents.add(`sms-jasmin|${REF}`);
      const r = await t.post('/v1/channels/sms/send', { ...sms, execute: true, approvalId: 'ap-1' });
      return { status: r.json().status as string, sends: t.jf.sends.length };
    };
    expect(await tryIp('100.64.1.5')).toEqual({ status: 'failed', sends: 0 });
    // Prywatne w produkcji z allowlista CIDR tez zostaje zablokowane (wyjatek dotyczy tylko CGNAT).
    expect((await tryIp('10.1.2.3', '10.0.0.0/8')).sends).toBe(0);
    // Prywatny zakres jest dozwolony przy polityce produkcyjnej tylko z allowPrivate; tu: CGNAT w CIDR.
    expect(await tryIp('100.64.1.5', '100.64.0.0/16')).toEqual({ status: 'sent', sends: 1 });
    expect((await tryIp('100.65.1.5', '100.64.0.0/16')).sends).toBe(0); // poza zakresem wpisu
    expect((await tryIp('100.100.100.200', '100.64.0.0/10')).sends).toBe(0); // metadane chmur: wymagany wpis /32
    expect((await tryIp('100.100.100.200', '100.100.100.200/32')).sends).toBe(1);
  });

  it('parseCidrAllowlist: wpisy spoza CGNAT, zbyt szerokie i niejednoznaczne sa pomijane', () => {
    expect(parseCidrAllowlist('0.0.0.0/0, 100.0.0.0/8, 10.0.0.0/8, 100.064.0.0/16, 100.64.0.0/33, smiec, 100.64.0.1/32')).toHaveLength(1);
  });
});
