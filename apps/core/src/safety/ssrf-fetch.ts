import { isIP } from 'node:net';
import {
  assertResolvedAddress,
  defaultDnsResolver,
  pinnedNodeFetch,
  type DnsResolver,
  type PinnedFetch,
  type SsrfPolicy,
} from '../channels/telephony/security.js';

// P1-5 (SSRF): wspolny strazznik DNS dla wywolan wychodzacych, ktore wczesniej nie rozwiazywaly adresu docelowego.
// Host nie-IP jest rozwiazywany, KAZDY adres walidowany (rebinding, CNAME do 10.x), a polaczenie przypinane do adresu.

export interface DnsGuardOptions {
  policy: SsrfPolicy;
  resolver?: DnsResolver;
  pinnedFetch?: PinnedFetch;
}

export interface GuardedResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type GuardedFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<GuardedResponse>;

/** Rzuca `ssrf_blocked:*` gdy host rozwiazuje sie na zabroniony adres; zwraca adres do przypiecia (dla literalu IP: ten sam adres po walidacji). */
export async function resolveAndAssert(host: string, o: DnsGuardOptions): Promise<string> {
  const bare = host.replace(/^\[|\]$/g, '');
  if (isIP(bare) !== 0) {
    assertResolvedAddress(bare, o.policy);
    return bare;
  }
  const addrs = await (o.resolver ?? defaultDnsResolver)(bare);
  if (addrs.length === 0) throw new Error('ssrf_blocked:dns_no_address');
  for (const a of addrs) assertResolvedAddress(a, o.policy); // jeden zly adres odrzuca calosc
  return addrs[0]!;
}

/** Owija fetch: DNS + walidacja + pinowanie, bez przekierowan. */
export function createDnsGuardedFetch(o: DnsGuardOptions): GuardedFetch {
  return async (rawUrl, init) => {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('ssrf_blocked:bad_scheme');
    if (url.protocol === 'http:' && !o.policy.allowPrivate) throw new Error('ssrf_blocked:https_required');
    const address = await resolveAndAssert(url.hostname, o);
    const reqInit: RequestInit = { method: init.method, headers: init.headers, redirect: 'manual' };
    if (init.body !== undefined) reqInit.body = init.body;
    if (init.signal) reqInit.signal = init.signal;
    const res = await (o.pinnedFetch ?? pinnedNodeFetch)(url, reqInit, address);
    return { ok: res.status >= 200 && res.status < 300, status: res.status, json: () => res.json() };
  };
}

type Env = Record<string, string | undefined>;

/** ERP: strazznik DNS tylko gdy ACOS_ERP_SSRF_DNS_CHECK=1 (domyslnie wylaczony, bo ERP on-premise bywa w sieci prywatnej). Prywatne: ACOS_ERP_ALLOW_PRIVATE=1. */
export const isErpSsrfCheckEnabled = (env: Env): boolean => env['ACOS_ERP_SSRF_DNS_CHECK'] === '1';

export function erpSsrfPolicy(env: Env): SsrfPolicy {
  return { allowPrivate: env['ACOS_ERP_ALLOW_PRIVATE'] === '1', requireHttpsExternal: true, blockPrivate: env['ACOS_ERP_ALLOW_PRIVATE'] !== '1' };
}
