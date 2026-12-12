import { createHmac, timingSafeEqual } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import type { Clock } from '@acos/contracts';
import { carriesCredentials } from '../../safety/credential-detect.js';
import type { HttpClient } from './types.js';

// D-03: zabezpieczenia webhookow i wywolan wychodzacych (SSRF, HMAC, limit zadan).

// Lista "host" lub "host:port" rozdzielona przecinkami (np. z env ACOS_TELEPHONY_ALLOWED_HOSTS).
export function parseHostAllowlist(raw: string | undefined): ReadonlySet<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter((h) => h.length > 0),
  );
}

// fe[89ab]x = cala fe80::/10; localhost (takze z kropka i *.localhost).
const BLOCKED_HOST = /^(127\.|169\.254\.|0\.0\.0\.0$|\[?::1\]?$|\[?::\]?$|\[?fe[89ab][0-9a-f]:|\[?::ffff:(127\.|7f|169\.254\.|a9fe|0\.0\.0\.0)|(.+\.)?localhost\.?$)/i;

// IPv4 wpisane wprost lub osadzone w IPv6 (::ffff:a.b.c.d; WHATWG normalizuje do ::ffff:hhhh:hhhh).
function embeddedIpv4(host: string): string | undefined {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return h;
  const m = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
  if (m) {
    const hi = parseInt(m[1]!, 16);
    const lo = parseInt(m[2]!, 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  const d = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(h);
  if (d) return d[1];
  // IPv4-compatible (::a:b), NAT64 (64:ff9b::a:b), 6to4 (2002:a:b::): ten sam adres v4 co wyzej.
  const w = /^(?:::|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$|^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4})(?::|$)/.exec(h);
  if (w) {
    const hi = parseInt((w[1] ?? w[3])!, 16);
    const lo = parseInt((w[2] ?? w[4])!, 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return undefined;
}

// Zakresy prywatne RFC1918 (10/8, 172.16/12, 192.168/16), IPv6 ULA fc00::/7 i site-local fec0::/10;
// T-02: takze 192.0.0.0/24, benchmark 198.18.0.0/15, multicast 224/4 i zarezerwowane 240/4 (nie sa publicznymi celami).
export function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (/^f[cd][0-9a-f]{2}:/.test(h) || /^fe[cdef][0-9a-f]:/.test(h)) return true;
  const v4 = embeddedIpv4(h);
  if (!v4) return false;
  const [a, b, c] = v4.split('.').map(Number) as [number, number, number];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

// R-01: CGNAT 100.64.0.0/10 (CGNAT) blokowany domyslnie we wszystkich trybach; wyjatek tylko przez jawna allowliste CIDR.
export function isCgnatHost(host: string): boolean {
  const v4 = embeddedIpv4(host);
  if (!v4) return false;
  const [a, b] = v4.split('.').map(Number) as [number, number];
  return a === 100 && b >= 64 && b <= 127;
}

const CGNAT_BASE = ((100 << 24) | (64 << 16)) >>> 0;
const CGNAT_MASK = 0xffc00000;
// Metadane chmur (Alibaba) w CGNAT: wyjatek tylko dla wpisu /32 dokladnie na ten adres.
const CGNAT_METADATA = ((100 << 24) | (100 << 16) | (100 << 8) | 200) >>> 0;

export type Ipv4Cidr = { base: number; mask: number };

function ipv4ToInt(v4: string): number | undefined {
  const parts = v4.split('.');
  if (parts.length !== 4) return undefined;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p) || Number(p) > 255) return undefined;
    n = n * 256 + Number(p);
  }
  return n;
}

// Niepoprawne wpisy sa pomijane (fail-closed: mniej wyjatkow od blokady).
// S-01: wyjatek dotyczy wylacznie CGNAT, wiec wpis spoza 100.64.0.0/10 (np. 0.0.0.0/0, 100.0.0.0/8) jest odrzucany,
// a zero wiodace w oktecie (niejednoznaczne: ósemkowe w inet_aton) tez.
export function parseCidrAllowlist(raw: string | undefined): readonly Ipv4Cidr[] {
  const out: Ipv4Cidr[] = [];
  for (const item of (raw ?? '').split(',')) {
    const m = /^\s*(\d{1,3}(?:\.\d{1,3}){3})(?:\/(\d{1,2}))?\s*$/.exec(item);
    if (!m) continue;
    const ip = ipv4ToInt(m[1]!);
    const bits = m[2] === undefined ? 32 : Number(m[2]);
    if (ip === undefined || bits > 32 || /(?:^|\.)0\d/.test(m[1]!)) continue;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    const base = (ip & mask) >>> 0;
    if (bits < 10 || (base & CGNAT_MASK) >>> 0 !== CGNAT_BASE) continue;
    out.push({ base, mask });
  }
  return out;
}

function inCidrs(host: string, cidrs: readonly Ipv4Cidr[] | undefined): boolean {
  const v4 = embeddedIpv4(host);
  const ip = v4 === undefined ? undefined : ipv4ToInt(v4);
  if (ip === undefined || !cidrs) return false;
  return cidrs.some((c) => ((ip & c.mask) >>> 0) === c.base && (ip !== CGNAT_METADATA || c.mask === 0xffffffff));
}

function assertNotCgnat(host: string, policy?: SsrfPolicy): void {
  if (isCgnatHost(host) && !inCidrs(host, policy?.allowCidrs)) throw new Error('ssrf_blocked:cgnat');
}

function isLoopbackOrMetadataHost(host: string): boolean {
  const v4 = embeddedIpv4(host);
  return BLOCKED_HOST.test(host) || (v4 !== undefined && (BLOCKED_HOST.test(v4) || v4.startsWith('0.')));
}

export interface SsrfPolicy {
  // true: zakresy prywatne dozwolone (ACOS_TELEPHONY_ALLOW_PRIVATE=1 albo tryb nieprodukcyjny).
  allowPrivate: boolean;
  // true: hosty zewnetrzne (nieprywatne) tylko po https.
  requireHttpsExternal: boolean;
  // true: ACOS_TELEPHONY_BLOCK_PRIVATE=1, blokada RFC1918/ULA oraz loopback (takze ::ffff:127.0.0.1) niezaleznie od allowLoopback i ALLOW_PRIVATE.
  blockPrivate?: boolean;
  // Hosty sieci sandboxu (ACOS_TELEPHONY_PLAINTEXT_HOSTS), dla ktorych dane uwierzytelniajace moga isc po http.
  plaintextHosts?: ReadonlySet<string>;
  // ACOS_TELEPHONY_ALLOW_CIDRS: jawne wyjatki od blokady CGNAT 100.64.0.0/10 (np. sieć VPN sandboxu serwera testowego).
  allowCidrs?: readonly Ipv4Cidr[];
}

// Produkcja (NODE_ENV=production): prywatne zablokowane bez flagi, https wymagane dla hostow zewnetrznych.
// Poza produkcja (dev/test/sandbox): zachowanie bez zmian.
export function ssrfPolicyFromEnv(env: Record<string, string | undefined>): SsrfPolicy {
  const prod = env['NODE_ENV'] === 'production';
  const block = env['ACOS_TELEPHONY_BLOCK_PRIVATE'] === '1';
  const plaintextHosts = parseHostAllowlist(env['ACOS_TELEPHONY_PLAINTEXT_HOSTS']);
  const allowCidrs = parseCidrAllowlist(env['ACOS_TELEPHONY_ALLOW_CIDRS']);
  return {
    allowPrivate: !block && (!prod || env['ACOS_TELEPHONY_ALLOW_PRIVATE'] === '1'),
    requireHttpsExternal: prod,
    ...(block ? { blockPrivate: true } : {}),
    ...(plaintextHosts.size > 0 ? { plaintextHosts } : {}),
    ...(allowCidrs.length > 0 ? { allowCidrs } : {}),
  };
}

// Bez rozwiazywania DNS: dozwolony jest wylacznie host z allowlisty (wlasciciel odpowiada za jej zawartosc).
export function assertAllowedUrl(rawUrl: string, allow: ReadonlySet<string>, opts?: { allowLoopback?: boolean; policy?: SsrfPolicy }): URL {
  if (allow.size === 0) throw new Error('ssrf_blocked:empty_allowlist');
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('ssrf_blocked:invalid_url');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('ssrf_blocked:protocol');
  if (url.username || url.password) throw new Error('ssrf_blocked:userinfo');
  const host = url.hostname.toLowerCase();
  const withPort = url.port ? `${host}:${url.port}` : host;
  if (!allow.has(host) && !allow.has(withPort)) throw new Error('ssrf_blocked:host_not_allowed');
  if ((opts?.allowLoopback !== true || opts.policy?.blockPrivate === true) && isLoopbackOrMetadataHost(host)) throw new Error('ssrf_blocked:loopback_or_metadata');
  assertNotCgnat(host, opts?.policy);
  const priv = isPrivateHost(host);
  if (priv && opts?.policy && !opts.policy.allowPrivate) throw new Error('ssrf_blocked:private_range');
  if (!priv && opts?.policy?.requireHttpsExternal && url.protocol !== 'https:') throw new Error('ssrf_blocked:https_required');
  return url;
}

const MAX_RESPONSE_BYTES = 64 * 1024;

function isLoopbackHost(host: string): boolean {
  const v4 = embeddedIpv4(host);
  return host === 'localhost' || host === '::1' || host === '[::1]' || (v4 !== undefined && v4.startsWith('127.'));
}

// Dane uwierzytelniajace tylko po https, poza loopbackiem i hostami sandboxu.
export function assertCredentialTransport(url: URL, req: { headers?: Record<string, string> | undefined; body?: string | undefined }, policy?: SsrfPolicy): void {
  if (!policy || url.protocol === 'https:' || !carriesCredentials({ ...req, url: url.toString() })) return;
  const host = url.hostname.toLowerCase();
  const withPort = url.port ? `${host}:${url.port}` : host;
  if (isLoopbackHost(host) && policy.blockPrivate !== true) return;
  if (policy.plaintextHosts?.has(host) || policy.plaintextHosts?.has(withPort)) return;
  throw new Error('ssrf_blocked:https_required_for_credentials');
}

// Wstrzykiwany resolver DNS: zwraca WSZYSTKIE adresy hosta (A i AAAA).
export type DnsResolver = (host: string) => Promise<string[]>;
// Wykonuje zadanie z polaczeniem przypietym do zwalidowanego adresu IP (Host/SNI zostaja z URL).
export type PinnedFetch = (url: URL, init: RequestInit, address: string) => Promise<Response>;

export const defaultDnsResolver: DnsResolver = async (host) => (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);

// Waliduje adres IP po rozwiazaniu DNS (blokada loopback/link-local/metadata, a wg polityki takze prywatnych).
export function assertResolvedAddress(address: string, policy?: SsrfPolicy): void {
  let host: string;
  try {
    host = new URL(`http://${isIP(address) === 6 ? `[${address}]` : address}/`).hostname; // normalizacja (np. 0:0:0:0:0:0:0:1 -> [::1])
  } catch {
    throw new Error('ssrf_blocked:bad_resolved_address');
  }
  if (isIP(address) === 0) throw new Error('ssrf_blocked:bad_resolved_address');
  if (isLoopbackOrMetadataHost(host)) throw new Error('ssrf_blocked:loopback_or_metadata');
  assertNotCgnat(host, policy);
  if (isPrivateHost(host) && policy && !policy.allowPrivate) throw new Error('ssrf_blocked:private_range');
}

// Domyslne pinowanie: node:http(s) z lookup zwracajacym dokladnie zwalidowany adres (brak drugiego rozwiazania DNS).
export const pinnedNodeFetch: PinnedFetch = (url, init, address) =>
  new Promise<Response>((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const family = isIP(address);
    const req = mod.request(
      url,
      {
        method: init.method ?? 'GET',
        headers: init.headers as Record<string, string>,
        signal: init.signal ?? null,
        // Node >= 20 (autoSelectFamily) woła lookup z all:true i oczekuje tablicy; bez tego "Invalid IP address: undefined".
        lookup: (_h: string, o: { all?: boolean } | undefined, cb: (...a: unknown[]) => void) =>
          o && o.all ? cb(null, [{ address, family }]) : cb(null, address, family),
      } as http.RequestOptions,
      (res) => {
        const body = new ReadableStream<Uint8Array>({
          start(ctrl) {
            res.on('data', (c: Buffer) => ctrl.enqueue(new Uint8Array(c)));
            res.on('end', () => ctrl.close());
            res.on('error', (e) => ctrl.error(e));
          },
          cancel() {
            res.destroy();
          },
        });
        resolve(new Response(body, { status: res.statusCode ?? 502 }));
      },
    );
    req.on('error', reject);
    if (typeof init.body === 'string') req.write(init.body);
    req.end();
  });

export interface SafeHttpOptions {
  // Host (nie-IP) jest ZAWSZE rozwiazywany (domyslnie defaultDnsResolver, lookup all:true), KAZDY adres walidowany,
  // polaczenie przypiete do pierwszego adresu (zamkniecie TOCTOU DNS). Hosty bedace literalnym IP nie wymagaja DNS.
  resolver?: DnsResolver;
  pinnedFetch?: PinnedFetch;
  // Wylacznie testy z atrapa fetch: pomija rozwiazywanie i pinowanie (jawny opt-out, domyslnie false).
  unsafeSkipDnsPin?: boolean;
}

export function createSafeHttpClient(allow: ReadonlySet<string>, fetchImpl: typeof fetch = fetch, policy?: SsrfPolicy, opts?: SafeHttpOptions): HttpClient {
  return async (req) => {
    const url = assertAllowedUrl(req.url, allow, policy ? { policy } : undefined);
    assertCredentialTransport(url, req, policy);
    const init: RequestInit = {
      method: req.method,
      headers: req.headers ?? {},
      redirect: 'manual',
      signal: AbortSignal.timeout(req.timeoutMs ?? 10000),
    };
    if (req.body !== undefined) init.body = req.body;
    let res: Response;
    const bare = url.hostname.replace(/^\[|\]$/g, '');
    if (opts?.unsafeSkipDnsPin !== true && isIP(bare) === 0) {
      const addrs = await (opts?.resolver ?? defaultDnsResolver)(url.hostname);
      if (addrs.length === 0) throw new Error('ssrf_blocked:dns_no_address');
      for (const a of addrs) assertResolvedAddress(a, policy); // jeden zly adres odrzuca calosc (round-robin rebinding)
      res = await (opts?.pinnedFetch ?? pinnedNodeFetch)(url, init, addrs[0]!);
    } else {
      res = await fetchImpl(url.toString(), init);
    }
    return { status: res.status, body: await readBodyLimited(res, MAX_RESPONSE_BYTES) };
  };
}

// Czyta body strumieniowo i przerywa po limicie bajtow (bez buforowania calej odpowiedzi).
// Brak res.body (mock/odpowiedz bez strumienia): fallback do text() ucietego do limitu.
// Ucieta w srodku znaku UTF-8 koncowka jest odrzucana (bez U+FFFD).
async function readBodyLimited(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    const text = typeof res.text === 'function' ? await res.text() : '';
    const bytes = Buffer.from(text, 'utf8');
    if (bytes.length <= maxBytes) return text;
    return new TextDecoder().decode(bytes.subarray(0, maxBytes), { stream: true });
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = maxBytes - total;
    chunks.push(value.length > room ? value.subarray(0, room) : value);
    total += Math.min(value.length, room);
    if (total >= maxBytes) {
      await reader.cancel();
      break;
    }
  }
  return new TextDecoder().decode(Buffer.concat(chunks), { stream: true });
}

export function signWebhook(secret: string, timestamp: string, rawBody: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex');
}

export type WebhookVerdict =
  | { ok: true }
  | { ok: false; reasonCode: 'signature_missing' | 'signature_invalid' | 'timestamp_invalid' | 'timestamp_stale' };

export function verifyWebhook(o: {
  secret: string;
  rawBody: string;
  signatureHeader: string | undefined;
  timestampHeader: string | undefined;
  clock: Clock;
  toleranceSec?: number;
}): WebhookVerdict {
  if (!o.signatureHeader) return { ok: false, reasonCode: 'signature_missing' };
  if (!o.timestampHeader || !/^\d{1,12}$/.test(o.timestampHeader)) return { ok: false, reasonCode: 'timestamp_invalid' };
  const skew = Math.abs(o.clock.nowMs() - Number(o.timestampHeader) * 1000);
  if (skew > (o.toleranceSec ?? 300) * 1000) return { ok: false, reasonCode: 'timestamp_stale' };
  if (!o.secret) return { ok: false, reasonCode: 'signature_invalid' };
  const provided = o.signatureHeader.startsWith('sha256=') ? o.signatureHeader.slice(7) : o.signatureHeader;
  if (!/^[0-9a-f]{64}$/i.test(provided)) return { ok: false, reasonCode: 'signature_invalid' };
  const expected = Buffer.from(signWebhook(o.secret, o.timestampHeader, o.rawBody), 'hex');
  const got = Buffer.from(provided, 'hex');
  return got.length === expected.length && timingSafeEqual(got, expected) ? { ok: true } : { ok: false, reasonCode: 'signature_invalid' };
}

// Token DLR Jasmin w dlr-url (Jasmin nie podpisuje callbackow ani nie pozwala dodac naglowkow): HMAC-SHA256(sekret, 'jasmin-dlr.' + kanal), hex.
// Token jest stalym znacznikiem kanalu (bez ochrony replay; callback jest idempotentny, a URL wymaga TLS). Porownanie w stalym czasie.
export function signDlrToken(secret: string, channel: string): string {
  return createHmac('sha256', secret).update(`jasmin-dlr.${channel}`, 'utf8').digest('hex');
}

export function verifyDlrToken(secret: string, channel: string, token: string | undefined): boolean {
  if (!secret || !token || !/^[0-9a-f]{64}$/i.test(token)) return false;
  const expected = Buffer.from(signDlrToken(secret, channel), 'hex');
  const got = Buffer.from(token, 'hex');
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export const DLR_TOKEN_HEADER = 'x-acos-dlr-token';
export const DLR_SIGNATURE_HEADER = 'x-acos-dlr-signature';

// Podpis DLR: hex HMAC-SHA256(sekret, `${timestamp}.${rawBody}`); timestamp to surowa wartosc naglowka x-acos-dlr-timestamp.
export function signDlrBody(secret: string, timestamp: string, raw: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${raw}`, 'utf8').digest('hex');
}

export function verifyDlrSignature(secret: string, timestamp: string | undefined, raw: string, signature: string | undefined): boolean {
  if (!secret || !timestamp || !signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = Buffer.from(signDlrBody(secret, timestamp, raw), 'hex');
  const got = Buffer.from(signature, 'hex');
  return got.length === expected.length && timingSafeEqual(got, expected);
}


// Token DLR: naglowek (ustawiany przez reverse proxy, nie trafia do logow URL) ma pierwszenstwo przed ?t=.
export function extractDlrToken(query: unknown, headers: Record<string, unknown> | undefined): string | undefined {
  const h = headers?.[DLR_TOKEN_HEADER];
  const fromHeader = Array.isArray(h) ? h[0] : h;
  if (typeof fromHeader === 'string' && fromHeader.length > 0) return fromHeader;
  const t = (query as Record<string, unknown> | undefined)?.['t'];
  return typeof t === 'string' ? t : undefined;
}

const MAX_KEYS = 10000;

export class FixedWindowRateLimiter {
  private readonly slots = new Map<string, { count: number; resetAt: number }>();
  constructor(
    private readonly clock: Clock,
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  check(key: string): { allowed: boolean; retryAfterMs: number } {
    const now = this.clock.nowMs();
    let slot = this.slots.get(key);
    if (!slot && this.slots.size >= MAX_KEYS) {
      for (const [k, v] of this.slots) if (v.resetAt <= now) this.slots.delete(k);
      // S-01: pelna mapa nie moze blokowac nowych (legalnych) kluczy: wypieramy najstarszy wpis (kolejnosc wstawiania).
      while (this.slots.size >= MAX_KEYS) {
        const oldest = this.slots.keys().next();
        if (oldest.done) break;
        this.slots.delete(oldest.value);
      }
    }
    if (!slot || slot.resetAt <= now) {
      slot = { count: 0, resetAt: now + this.windowMs };
      this.slots.set(key, slot);
    }
    if (slot.count >= this.max) return { allowed: false, retryAfterMs: slot.resetAt - now };
    slot.count += 1;
    return { allowed: true, retryAfterMs: 0 };
  }
}
