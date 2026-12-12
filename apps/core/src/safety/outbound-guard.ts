import {
  defaultDnsResolver,
  isCgnatHost,
  isPrivateHost,
  parseCidrAllowlist,
  parseHostAllowlist,
  pinnedNodeFetch,
  type DnsResolver,
  type PinnedFetch,
  type SsrfPolicy,
} from '../channels/telephony/security.js';
import { resolveAndAssert } from './ssrf-fetch.js';

// Strazznik DNS/SSRF dla wywolan wychodzacych, ktorych URL pochodzi z konfiguracji (klient Omniusa,
// dostawcy LLM codiX/Gemini, brama LLM workera). Zmienne: ACOS_OUTBOUND_ALLOWED_HOSTS (host lub host:port,
// po przecinku), ACOS_OUTBOUND_ALLOW_PRIVATE=1, ACOS_OUTBOUND_GUARD=1 (wymusza strazznika poza produkcja).
// Domyslnie: produkcja = strazznik aktywny (prywatne/loopback/metadane/CGNAT zablokowane, zewnetrzne tylko https);
// poza produkcja = zwykly fetch (lokalne adresy dev dzialaja jak dotad).

type Env = Record<string, string | undefined>;

export interface OutboundGuardDeps {
  resolver?: DnsResolver;
  pinnedFetch?: PinnedFetch;
  /** Fetch uzywany, gdy strazznik jest nieaktywny lub host loopback jest jawnie dopuszczony (domyslnie globalny fetch). */
  plainFetch?: typeof fetch;
}

const CGNAT_ALL = parseCidrAllowlist('100.64.0.0/10');

function isLocalName(host: string): boolean {
  return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127\./.test(host);
}

export function outboundGuardActive(env: Env): boolean {
  return env['NODE_ENV'] === 'production' || env['ACOS_OUTBOUND_GUARD'] === '1';
}

function listed(env: Env, url: URL): boolean {
  const allow = parseHostAllowlist(env['ACOS_OUTBOUND_ALLOWED_HOSTS']);
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return allow.has(host) || (url.port !== '' && allow.has(`${host}:${url.port}`));
}

/** Polityka dla hosta: host z allowlisty (jawne zaufanie operatora) moze byc prywatny/CGNAT i po http. */
export function outboundPolicyFor(env: Env, url: URL): SsrfPolicy {
  if (listed(env, url)) return { allowPrivate: true, requireHttpsExternal: false, allowCidrs: CGNAT_ALL };
  if (env['ACOS_OUTBOUND_ALLOW_PRIVATE'] === '1') return { allowPrivate: true, requireHttpsExternal: true, allowCidrs: CGNAT_ALL };
  return { allowPrivate: false, requireHttpsExternal: true, blockPrivate: true };
}

/** Fetch z walidacja DNS (kazdy adres), pinowaniem polaczenia i bez przekierowan; zwraca prawdziwy Response. */
export function outboundFetchFromEnv(env: Env, deps: OutboundGuardDeps = {}): typeof fetch {
  const plain: typeof fetch = deps.plainFetch ?? ((i, init) => fetch(i, init));
  if (!outboundGuardActive(env)) return plain;
  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('ssrf_blocked:bad_scheme');
    if (url.username || url.password) throw new Error('ssrf_blocked:userinfo');
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    // Jawnie dopuszczony loopback (np. sidecar na tym samym hoscie): bez DNS, zwykly fetch.
    if (isLocalName(host) && listed(env, url)) return plain(url.toString(), { ...init, redirect: 'manual' });
    const policy = outboundPolicyFor(env, url);
    const address = await resolveAndAssert(host, { policy, resolver: deps.resolver ?? defaultDnsResolver });
    if (url.protocol === 'http:' && policy.requireHttpsExternal && !(isPrivateHost(address) || isCgnatHost(address))) {
      throw new Error('ssrf_blocked:https_required');
    }
    return (deps.pinnedFetch ?? pinnedNodeFetch)(url, { ...init, redirect: 'manual' }, address);
  }) as typeof fetch;
}
