import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  McpHttpConfigError,
  authenticate,
  createMcpRequestHandler,
  issueMcpToken,
  loadMcpHttpConfig,
  normalizeFingerprint,
  verifyMcpToken,
} from '../src/http.js';
import { FP_A, FP_B, setup } from './helpers.js';

const SECRET = 's'.repeat(40);
const T0 = Date.parse('2026-12-01T10:00:00Z');

describe('mcp-http-config', () => {
  const base = { ACOS_MCP_TLS_CERT_FILE: '/c.pem', ACOS_MCP_TLS_KEY_FILE: '/k.pem', ACOS_MCP_TLS_CA_FILE: '/ca.pem' };
  it('domyslnie mTLS, porty i limity z env', () => {
    const c = loadMcpHttpConfig({ ...base, ACOS_MCP_HTTP_PORT: '9443' });
    expect(c).toMatchObject({ authMode: 'mtls', port: 9443, host: '127.0.0.1', tokenSecret: null, maxTokenTtlSec: 900 });
  });
  it('fail-closed: brak plikow TLS, brak CA w mTLS, krotki sekret, zly tryb, zly port', () => {
    expect(() => loadMcpHttpConfig({})).toThrow(McpHttpConfigError);
    expect(() => loadMcpHttpConfig({ ACOS_MCP_TLS_CERT_FILE: '/c', ACOS_MCP_TLS_KEY_FILE: '/k' })).toThrow(/CA/);
    expect(() => loadMcpHttpConfig({ ...base, ACOS_MCP_AUTH_MODE: 'token', ACOS_MCP_TOKEN_SECRET: 'krotki' })).toThrow(/32/);
    expect(() => loadMcpHttpConfig({ ...base, ACOS_MCP_AUTH_MODE: 'x' })).toThrow(/AUTH_MODE/);
    expect(() => loadMcpHttpConfig({ ...base, ACOS_MCP_HTTP_PORT: '99999' })).toThrow(/PORT/);
  });
  it('tryb token nie wymaga CA', () => {
    const c = loadMcpHttpConfig({ ACOS_MCP_TLS_CERT_FILE: '/c', ACOS_MCP_TLS_KEY_FILE: '/k', ACOS_MCP_AUTH_MODE: 'token', ACOS_MCP_TOKEN_SECRET: SECRET });
    expect(c.tlsCaFile).toBeNull();
  });
});

describe('mcp-http-token', () => {
  it('poprawny token zwraca odcisk', () => {
    expect(verifyMcpToken(SECRET, issueMcpToken(SECRET, FP_A, 60, T0), T0 + 1000, 900)).toBe(FP_A);
  });
  it('wygasly, zla sygnatura, inny sekret, TTL ponad limit, smieci: null', () => {
    const t = issueMcpToken(SECRET, FP_A, 60, T0);
    expect(verifyMcpToken(SECRET, t, T0 + 61_000, 900)).toBeNull();
    const [v, p, s] = t.split('.');
    expect(verifyMcpToken(SECRET, `${v}.${p}.${s?.slice(0, -2)}AA`, T0, 900)).toBeNull();
    expect(verifyMcpToken('x'.repeat(40), t, T0, 900)).toBeNull();
    expect(verifyMcpToken(SECRET, issueMcpToken(SECRET, FP_A, 3600, T0), T0, 900)).toBeNull();
    expect(verifyMcpToken(SECRET, 'abc', T0, 900)).toBeNull();
    expect(verifyMcpToken(SECRET, 'v1.e30.AAAA', T0, 900)).toBeNull();
  });
  it('podmiana odcisku w payloadzie lamie sygnature', () => {
    const [v, , s] = issueMcpToken(SECRET, FP_A, 60, T0).split('.');
    const forged = Buffer.from(JSON.stringify({ fp: FP_B, iat: T0 / 1000, exp: T0 / 1000 + 60 })).toString('base64url');
    expect(verifyMcpToken(SECRET, `${v}.${forged}.${s}`, T0, 900)).toBeNull();
  });
});

describe('mcp-http-authenticate', () => {
  const tok = issueMcpToken(SECRET, FP_B, 60, T0);
  const cfg = (authMode: 'mtls' | 'token' | 'either') => ({ authMode, tokenSecret: SECRET, maxTokenTtlSec: 900 });
  it('mtls: tylko certyfikat, token ignorowany', () => {
    expect(authenticate(cfg('mtls'), { peerFingerprint: FP_A, authorization: undefined }, T0)).toBe(FP_A);
    expect(authenticate(cfg('mtls'), { peerFingerprint: null, authorization: `Bearer ${tok}` }, T0)).toBeNull();
  });
  it('token: tylko token, certyfikat ignorowany', () => {
    expect(authenticate(cfg('token'), { peerFingerprint: FP_A, authorization: undefined }, T0)).toBeNull();
    expect(authenticate(cfg('token'), { peerFingerprint: FP_A, authorization: `Bearer ${tok}` }, T0)).toBe(FP_B);
  });
  it('either: certyfikat ma pierwszenstwo, potem token', () => {
    expect(authenticate(cfg('either'), { peerFingerprint: FP_A, authorization: `Bearer ${tok}` }, T0)).toBe(FP_A);
    expect(authenticate(cfg('either'), { peerFingerprint: null, authorization: `Bearer ${tok}` }, T0)).toBe(FP_B);
    expect(authenticate(cfg('either'), { peerFingerprint: null, authorization: 'Basic x' }, T0)).toBeNull();
  });
  it('normalizeFingerprint zdejmuje dwukropki i male litery', () => {
    expect(normalizeFingerprint('AA:BB:0F')).toBe('aabb0f');
  });
});

describe('mcp-http-handler', () => {
  let server: Server | null = null;
  afterEach(() => {
    server?.close();
    server = null;
  });

  async function boot(mode: 'mtls' | 'token' | 'either', peer: string | null = null, maxBodyBytes = 65_536) {
    const s = setup();
    const handler = createMcpRequestHandler({
      gateway: s.gw,
      config: { authMode: mode, tokenSecret: SECRET, maxTokenTtlSec: 900, maxBodyBytes },
      now: () => T0,
      fingerprintOf: () => peer,
    });
    server = createServer(handler);
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = (body: unknown, headers: Record<string, string> = {}, path = '/mcp') =>
      fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    return { s, base, post };
  }
  const bearer = (fp = FP_A) => ({ authorization: `Bearer ${issueMcpToken(SECRET, fp, 60, T0)}` });
  const call = (id = 1) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'kb_search', arguments: {} } });

  it('401 bez uwierzytelnienia, przez gateway nic nie przechodzi', async () => {
    const { s, post } = await boot('token');
    const r = await post(call());
    expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toBe('Bearer');
    expect(s.calls).toEqual([]);
  });
  it('tools/call z tokenem: wynik i audyt', async () => {
    const { s, post } = await boot('token');
    const r = await post(call(), bearer());
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'Jawny fakt.' }], isError: false } });
    expect(s.calls[0]?.outcome).toBe('ok');
  });
  it('tools/call z odciskiem mTLS (hook gniazda)', async () => {
    const { post } = await boot('mtls', FP_A);
    expect((await post(call())).status).toBe(200);
  });
  it('tools/list pokazuje tylko narzedzia klienta; nieznany klient dostaje pusta liste', async () => {
    const { post } = await boot('token');
    const ok = (await (await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, bearer(FP_A))).json()) as { result: { tools: { name: string }[] } };
    expect(ok.result.tools.map((t) => t.name)).toEqual(['kb_search']);
    const unk = (await (await post({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, bearer(FP_B))).json()) as { result: { tools: unknown[] } };
    expect(unk.result.tools).toEqual([]);
  });
  it('nieznany klient lub narzedzie: 403; limit: 429 z retry-after', async () => {
    const { post } = await boot('token');
    expect((await post(call(), bearer(FP_B))).status).toBe(403);
    for (let i = 0; i < 3; i++) expect((await post(call(i), bearer())).status).toBe(200);
    const r = await post(call(9), bearer());
    expect(r.status).toBe(429);
    expect(r.headers.get('retry-after')).toBe('60');
  });
  it('initialize, nieznana metoda, bledne wejscie, rozmiar, metoda i sciezka', async () => {
    const { post, base } = await boot('token', null, 1024);
    const h = bearer();
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'initialize' }, h)).status).toBe(200);
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'nope' }, h)).status).toBe(404);
    expect((await post('{zly', h)).status).toBe(400);
    expect((await post({ jsonrpc: '1.0', method: 'x' }, h)).status).toBe(400);
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {} }, h)).status).toBe(400);
    expect((await post('x'.repeat(5000), h)).status).toBe(413);
    expect((await post(call(), { ...h, 'content-type': 'text/plain' })).status).toBe(415);
    expect((await fetch(`${base}/mcp`, { headers: h })).status).toBe(405);
    expect((await post(call(), h, '/inne')).status).toBe(404);
  });
});

describe('mcp-http-f26', () => {
  it('token zawiera unikalny jti, odrzucany gdy uniewazniony', () => {
    const a = issueMcpToken(SECRET, FP_A, 60, T0);
    const b = issueMcpToken(SECRET, FP_A, 60, T0);
    expect(a).not.toBe(b);
    const jti = (JSON.parse(Buffer.from(a.split('.')[1] ?? '', 'base64url').toString()) as { jti: string }).jti;
    expect(verifyMcpToken(SECRET, a, T0, 900, (j) => j === jti)).toBeNull();
    expect(verifyMcpToken(SECRET, a, T0, 900, () => false)).toBe(FP_A);
  });
  it('limit 401 per IP: po limicie 429, kazda odmowa trafia do audytu', async () => {
    const s = setup();
    const entries: Array<{ action: string; meta?: unknown }> = [];
    const handler = createMcpRequestHandler({
      gateway: s.gw,
      config: { authMode: 'token', tokenSecret: SECRET, maxTokenTtlSec: 900, maxBodyBytes: 65_536 },
      now: () => T0,
      authFailLimit: 3,
      audit: { append: async (e) => void entries.push(e) },
    });
    const srv = createServer(handler);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/mcp`;
    const go = () => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await go()).status);
    srv.close();
    expect(codes).toEqual([401, 401, 401, 429, 429]);
    expect(entries.filter((e) => e.action === 'mcp.auth_failed')).toHaveLength(5);
  });
  it('F-28: authenticate odrzuca token z jti na liscie rewokacji', () => {
    const t = issueMcpToken(SECRET, FP_A, 60, T0);
    const jti = (JSON.parse(Buffer.from(t.split('.')[1] ?? '', 'base64url').toString()) as { jti: string }).jti;
    const cfg = { authMode: 'token' as const, tokenSecret: SECRET, maxTokenTtlSec: 900 };
    const input = { peerFingerprint: null, authorization: `Bearer ${t}` };
    expect(authenticate(cfg, input, T0, (j) => j === jti)).toBeNull();
    expect(authenticate(cfg, input, T0, () => false)).toBe(FP_A);
  });
  it('F-35: poprawny token z IP zablokowanego limitem 401 nie dostaje 429', async () => {
    const s = setup();
    const handler = createMcpRequestHandler({
      gateway: s.gw,
      config: { authMode: 'token', tokenSecret: SECRET, maxTokenTtlSec: 900, maxBodyBytes: 65_536 },
      now: () => T0,
      authFailLimit: 2,
    });
    const srv = createServer(handler);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/mcp`;
    const h = { 'content-type': 'application/json' };
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    const bad: number[] = [];
    for (let i = 0; i < 4; i++) bad.push((await fetch(url, { method: 'POST', headers: h, body })).status);
    const good = await fetch(url, { method: 'POST', headers: { ...h, authorization: `Bearer ${issueMcpToken(SECRET, FP_A, 60, T0)}` }, body });
    srv.close();
    expect(bad).toEqual([401, 401, 429, 429]);
    expect(good.status).toBe(200);
  });
  it('body ponad limit: 413 i zerwane polaczenie', async () => {
    const s = setup();
    const handler = createMcpRequestHandler({
      gateway: s.gw,
      config: { authMode: 'token', tokenSecret: SECRET, maxTokenTtlSec: 900, maxBodyBytes: 1024 },
      now: () => T0,
    });
    const srv = createServer(handler);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as AddressInfo).port;
    const net = await import('node:net');
    const out = await new Promise<{ data: string; closed: boolean }>((resolve) => {
      const sock = net.connect(port, '127.0.0.1');
      let data = '';
      sock.on('data', (d) => (data += d.toString()));
      sock.on('close', () => resolve({ data, closed: true }));
      sock.on('error', () => undefined);
      sock.write(`POST /mcp HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${issueMcpToken(SECRET, FP_A, 60, T0)}\r\nContent-Type: application/json\r\nContent-Length: 5000000\r\n\r\n${'a'.repeat(4096)}`);
    });
    srv.close();
    expect(out.data).toContain('413');
    expect(out.closed).toBe(true);
  });
});
