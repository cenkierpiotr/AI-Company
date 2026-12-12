// M6-T04 / W18: warstwa HTTP serwera MCP nad McpGateway (cala logika bramy zostaje w index.ts).
// Uwierzytelnienie: mTLS (odcisk certyfikatu klienta) albo token Bearer HMAC o krotkim TTL zwiazany z odciskiem klienta.
// Transport: JSON-RPC 2.0 przez POST /mcp (initialize, tools/list, tools/call). Konfiguracja wylacznie z env
// (sciezki do plikow TLS i sekret tokenu); zadnych sekretow w repo.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https';
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import type { TLSSocket } from 'node:tls';
import type { AuditSink } from '@acos/contracts';
import type { McpGateway } from './index.js';

export type McpAuthMode = 'mtls' | 'token' | 'either';

export interface McpHttpConfig {
  host: string;
  port: number;
  authMode: McpAuthMode;
  tlsCertFile: string;
  tlsKeyFile: string;
  tlsCaFile: string | null;
  tokenSecret: string | null;
  maxTokenTtlSec: number;
  maxBodyBytes: number;
}

export class McpHttpConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'McpHttpConfigError';
  }
}

function req(env: Record<string, string | undefined>, key: string): string {
  const v = env[key];
  if (v === undefined || v.trim() === '') throw new McpHttpConfigError(`Brak zmiennej srodowiskowej ${key}.`);
  return v.trim();
}

function int(env: Record<string, string | undefined>, key: string, def: number, min: number, max: number): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new McpHttpConfigError(`${key} musi byc liczba calkowita ${min}-${max}.`);
  return n;
}

/** Ladowanie konfiguracji z env. Fail-closed: tryb mTLS wymaga CA, tryb token wymaga sekretu min. 32 znaki. */
export function loadMcpHttpConfig(env: Record<string, string | undefined>): McpHttpConfig {
  const mode = (env['ACOS_MCP_AUTH_MODE'] ?? 'mtls').trim();
  if (mode !== 'mtls' && mode !== 'token' && mode !== 'either') {
    throw new McpHttpConfigError('ACOS_MCP_AUTH_MODE musi byc: mtls, token albo either.');
  }
  const tokenSecret = env['ACOS_MCP_TOKEN_SECRET']?.trim() || null;
  if (mode !== 'mtls' && (tokenSecret === null || tokenSecret.length < 32)) {
    throw new McpHttpConfigError('ACOS_MCP_TOKEN_SECRET musi miec min. 32 znaki dla trybu token/either.');
  }
  const tlsCaFile = env['ACOS_MCP_TLS_CA_FILE']?.trim() || null;
  if (mode !== 'token' && tlsCaFile === null) throw new McpHttpConfigError('Tryb mTLS wymaga ACOS_MCP_TLS_CA_FILE.');
  return {
    host: env['ACOS_MCP_HTTP_HOST']?.trim() || '127.0.0.1',
    port: int(env, 'ACOS_MCP_HTTP_PORT', 8443, 1, 65535),
    authMode: mode,
    tlsCertFile: req(env, 'ACOS_MCP_TLS_CERT_FILE'),
    tlsKeyFile: req(env, 'ACOS_MCP_TLS_KEY_FILE'),
    tlsCaFile,
    tokenSecret,
    maxTokenTtlSec: int(env, 'ACOS_MCP_TOKEN_MAX_TTL_SEC', 900, 1, 3600),
    maxBodyBytes: int(env, 'ACOS_MCP_MAX_BODY_BYTES', 65_536, 1024, 1_048_576),
  };
}

const b64u = (b: Buffer) => b.toString('base64url');
const sign = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest();

/** Token: `v1.<payload b64url>.<hmac b64url>`; payload = {fp, iat, exp, jti} (sekundy unix, jti = unikalny id tokenu). */
export function issueMcpToken(secret: string, fingerprint: string, ttlSec: number, nowMs: number): string {
  const iat = Math.floor(nowMs / 1000);
  const payload = b64u(Buffer.from(JSON.stringify({ fp: fingerprint, iat, exp: iat + ttlSec, jti: randomUUID() })));
  const data = `v1.${payload}`;
  return `${data}.${b64u(sign(secret, data))}`;
}

/** Zwraca odcisk klienta z waznego tokenu albo null (zla sygnatura, wygasl, TTL ponad limit). */
export function verifyMcpToken(secret: string, token: string, nowMs: number, maxTtlSec: number, isRevoked?: (jti: string) => boolean): string | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const expected = sign(secret, `v1.${parts[1]}`);
  const got = Buffer.from(parts[2] ?? '', 'base64url');
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[1] ?? '', 'base64url').toString('utf8')) as { fp?: unknown; iat?: unknown; exp?: unknown; jti?: unknown };
    if (typeof p.fp !== 'string' || typeof p.iat !== 'number' || typeof p.exp !== 'number') return null;
    if (typeof p.jti !== 'string' || p.jti === '' || isRevoked?.(p.jti) === true) return null;
    const now = Math.floor(nowMs / 1000);
    if (p.exp <= now || p.exp - p.iat > maxTtlSec || p.iat > now + 30) return null;
    return p.fp;
  } catch {
    return null;
  }
}

export interface AuthInput {
  /** Odcisk SHA-256 certyfikatu klienta, tylko gdy TLS zweryfikowal go wzgledem CA. */
  peerFingerprint: string | null;
  authorization: string | undefined;
}

/** Odcisk klienta (hex, male litery) albo null = brak uwierzytelnienia. */
export function authenticate(cfg: Pick<McpHttpConfig, 'authMode' | 'tokenSecret' | 'maxTokenTtlSec'>, input: AuthInput, nowMs: number, isRevoked?: (jti: string) => boolean): string | null {
  if (cfg.authMode !== 'token' && input.peerFingerprint !== null) return input.peerFingerprint;
  if (cfg.authMode !== 'mtls' && cfg.tokenSecret !== null && input.authorization?.startsWith('Bearer ')) {
    return verifyMcpToken(cfg.tokenSecret, input.authorization.slice(7).trim(), nowMs, cfg.maxTokenTtlSec, isRevoked);
  }
  return null;
}

export function normalizeFingerprint(fp256: string): string {
  return fp256.replace(/:/g, '').toLowerCase();
}

interface RpcRequest {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store', ...headers });
  res.end(text);
}

const rpcErr = (id: unknown, code: number, message: string, data?: unknown) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data === undefined ? {} : { data }) } });

async function readBody(r: IncomingMessage, max: number): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of r) {
    const b = c as Buffer;
    size += b.length;
    if (size > max) {
      // F-26: nie czytamy dalej; polaczenie zrywane po wyslaniu odpowiedzi 413 (patrz handle).
      r.pause();
      return null;
    }
    chunks.push(b);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function peerFingerprint(r: IncomingMessage): string | null {
  const s = r.socket as Partial<TLSSocket>;
  if (s.authorized !== true || typeof s.getPeerCertificate !== 'function') return null;
  const fp = s.getPeerCertificate().fingerprint256;
  return typeof fp === 'string' && fp !== '' ? normalizeFingerprint(fp) : null;
}

export interface McpHttpDeps {
  gateway: McpGateway;
  config: Pick<McpHttpConfig, 'authMode' | 'tokenSecret' | 'maxTokenTtlSec' | 'maxBodyBytes'>;
  now?: () => number;
  /** F-28: lista rewokacji jti podpieta w authenticate (true = token uniewazniony). */
  isRevoked?: (jti: string) => boolean;
  /** Test/transport hook: nadpisuje odcisk z gniazda TLS. */
  fingerprintOf?: (r: IncomingMessage) => string | null;
  /** F-26: audyt nieudanych uwierzytelnien (401) i blokad limitu. */
  audit?: AuditSink;
  /** F-26: limit nieudanych uwierzytelnien na IP w oknie (domyslnie 10 na 60 s). */
  authFailLimit?: number;
  authFailWindowMs?: number;
}

/** Limiter nieudanych uwierzytelnien per IP (okno przesuwne w pamieci, ograniczona liczba kluczy). */
export class AuthFailLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(private readonly limit: number, private readonly windowMs: number) {}
  private recent(ip: string, nowMs: number): number[] {
    const list = (this.hits.get(ip) ?? []).filter((t) => nowMs - t < this.windowMs);
    if (list.length === 0) this.hits.delete(ip);
    else this.hits.set(ip, list);
    return list;
  }
  blocked(ip: string, nowMs: number): boolean {
    return this.recent(ip, nowMs).length >= this.limit;
  }
  record(ip: string, nowMs: number): void {
    const list = this.recent(ip, nowMs);
    list.push(nowMs);
    this.hits.set(ip, list);
    if (this.hits.size > 10_000) {
      for (const k of [...this.hits.keys()]) this.recent(k, nowMs);
    }
    if (this.hits.size > 10_000) {
      const oldest = this.hits.keys().next().value;
      if (oldest !== undefined) this.hits.delete(oldest);
    }
  }
}

/** Handler niezalezny od transportu (https w produkcji, zwykly http w testach). */
export function createMcpRequestHandler(deps: McpHttpDeps): RequestListener {
  const now = deps.now ?? Date.now;
  const fpOf = deps.fingerprintOf ?? peerFingerprint;
  const limiter = new AuthFailLimiter(deps.authFailLimit ?? 10, deps.authFailWindowMs ?? 60_000);
  const auditAuth = async (ip: string, result: 'denied' | 'rate_limited', cid: string): Promise<void> => {
    try {
      await deps.audit?.append({ actor: { kind: 'system', id: 'mcp-http' }, action: 'mcp.auth_failed', meta: { ref_hash: createHash('sha256').update(ip).digest('hex').slice(0, 16), result, correlation_id: cid } });
    } catch {
      // audyt best-effort: awaria sinka nie zmienia odpowiedzi 401/429.
    }
  };
  return (r, res) => {
    void handle(r, res).catch(() => send(res, 500, rpcErr(null, -32603, 'Blad wewnetrzny.')));
  };

  async function handle(r: IncomingMessage, res: ServerResponse): Promise<void> {
    const correlationId = randomUUID();
    if (r.url !== '/mcp') return send(res, 404, rpcErr(null, -32601, 'Nie znaleziono.'));
    if (r.method !== 'POST') return send(res, 405, rpcErr(null, -32600, 'Dozwolony tylko POST.'), { allow: 'POST' });
    const ip = r.socket.remoteAddress ?? 'unknown';
    // F-35: uwierzytelnienie przed limiterem; poprawny token/mTLS nie jest blokowany przez limit 401 z tego IP.
    const fp = authenticate(deps.config, { peerFingerprint: fpOf(r), authorization: r.headers.authorization }, now(), deps.isRevoked);
    if (fp === null) {
      if (limiter.blocked(ip, now())) {
        await auditAuth(ip, 'rate_limited', correlationId);
        return send(res, 429, rpcErr(null, -32000, 'Zbyt wiele nieudanych uwierzytelnien.'), { 'retry-after': '60' });
      }
      limiter.record(ip, now());
      await auditAuth(ip, 'denied', correlationId);
    }
    if (fp === null) return send(res, 401, rpcErr(null, -32001, 'Brak uwierzytelnienia.'), { 'www-authenticate': 'Bearer' });
    if (!(r.headers['content-type'] ?? '').startsWith('application/json')) return send(res, 415, rpcErr(null, -32600, 'Wymagany application/json.'));
    const raw = await readBody(r, deps.config.maxBodyBytes);
    if (raw === null) {
      res.once('finish', () => r.destroy());
      return send(res, 413, rpcErr(null, -32600, 'Zbyt duze zadanie.'), { connection: 'close' });
    }
    let msg: RpcRequest;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isObj(parsed)) throw new Error('not object');
      msg = parsed;
    } catch {
      return send(res, 400, rpcErr(null, -32700, 'Niepoprawny JSON.'));
    }
    if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return send(res, 400, rpcErr(msg.id, -32600, 'Niepoprawne zadanie JSON-RPC.'));
    const id = msg.id;
    if (msg.method === 'initialize') {
      return send(res, 200, { jsonrpc: '2.0', id, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'acos-mcp', version: '0.0.0' } } });
    }
    if (msg.method === 'tools/list') {
      return send(res, 200, { jsonrpc: '2.0', id, result: { tools: await deps.gateway.listTools(fp) } });
    }
    if (msg.method === 'tools/call') {
      const p = isObj(msg.params) ? msg.params : {};
      if (typeof p['name'] !== 'string') return send(res, 400, rpcErr(id, -32602, 'Brak nazwy narzedzia.'));
      const args = isObj(p['arguments']) ? p['arguments'] : {};
      const out = await deps.gateway.call(fp, p['name'], args, correlationId);
      if (out.ok) return send(res, 200, { jsonrpc: '2.0', id, result: { content: out.items.map((text) => ({ type: 'text', text })), isError: false } });
      const code = out.error.code;
      const status = code === 'FORBIDDEN' ? 403 : code === 'RATE_LIMITED' ? 429 : 500;
      const headers: Record<string, string> = status === 429 ? { 'retry-after': '60' } : {};
      return send(res, status, rpcErr(id, -32000, out.error.message, { code, correlation_id: correlationId }), headers);
    }
    return send(res, 404, rpcErr(id, -32601, `Nieznana metoda: ${msg.method}`));
  }
}

/** Serwer HTTPS z mTLS (requestCert); klient bez waznego certyfikatu moze dalej uzyc tokenu w trybie token/either. */
export function createMcpHttpsServer(deps: Omit<McpHttpDeps, 'config'>, cfg: McpHttpConfig): HttpsServer {
  const useCert = cfg.authMode !== 'token';
  return createHttpsServer(
    {
      cert: readFileSync(cfg.tlsCertFile),
      key: readFileSync(cfg.tlsKeyFile),
      ...(cfg.tlsCaFile !== null ? { ca: readFileSync(cfg.tlsCaFile) } : {}),
      requestCert: useCert,
      rejectUnauthorized: cfg.authMode === 'mtls',
      minVersion: 'TLSv1.2',
    },
    createMcpRequestHandler({ ...deps, config: cfg }),
  );
}
