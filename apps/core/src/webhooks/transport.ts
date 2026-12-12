import { assertResolvedAddress, defaultDnsResolver, pinnedNodeFetch, type DnsResolver, type PinnedFetch, type SsrfPolicy } from '../channels/telephony/security.js';

/** Port wysylki HTTP webhooka. Produkcja: FetchWebhookTransport; testy: FakeWebhookTransport (bez sieci). */
export interface WebhookTransport {
  post(url: string, headers: Record<string, string>, body: string): Promise<{ status: number }>;
}

export class FakeWebhookTransport implements WebhookTransport {
  readonly sent: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
  /** Kolejka odpowiedzi (status albo blad); po wyczerpaniu 200. */
  readonly script: Array<number | Error> = [];
  async post(url: string, headers: Record<string, string>, body: string): Promise<{ status: number }> {
    this.sent.push({ url, headers, body });
    const next = this.script.shift();
    if (next instanceof Error) throw next;
    return { status: next ?? 200 };
  }
}

export type FetchLike = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string; redirect: 'manual'; signal: AbortSignal },
) => Promise<{ status: number }>;

export interface FetchTransportOptions {
  timeoutMs?: number;
  /** Wylacznie testy: podstawiony fetch, bez DNS i pinowania (jawny opt-out). */
  fetchImpl?: FetchLike;
  resolver?: DnsResolver;
  pinnedFetch?: PinnedFetch;
}

// Wysylka na zewnatrz: zawsze blokada prywatnych zakresow, loopback, metadata i CGNAT (niezaleznie od srodowiska).
const SSRF_POLICY: SsrfPolicy = { allowPrivate: false, requireHttpsExternal: true, blockPrivate: true };

/**
 * Realny transport: bez podazania za przekierowaniami, limit czasu, a host jest rozwiazywany przez DNS, KAZDY adres
 * walidowany (SSRF, DNS rebinding) i polaczenie przypiete do zwalidowanego adresu (wzorzec telephony/security).
 */
export class FetchWebhookTransport implements WebhookTransport {
  private readonly timeoutMs: number;
  constructor(private readonly o: FetchTransportOptions = {}) {
    this.timeoutMs = o.timeoutMs ?? 10_000;
  }
  async post(url: string, headers: Record<string, string>, body: string): Promise<{ status: number }> {
    const signal = AbortSignal.timeout(this.timeoutMs);
    if (this.o.fetchImpl) return { status: (await this.o.fetchImpl(url, { method: 'POST', headers, body, redirect: 'manual', signal })).status };
    const u = new URL(url);
    const addrs = await (this.o.resolver ?? defaultDnsResolver)(u.hostname);
    if (addrs.length === 0) throw new Error('ssrf_blocked:dns_no_address');
    for (const a of addrs) assertResolvedAddress(a, SSRF_POLICY); // jeden zly adres odrzuca calosc
    const res = await (this.o.pinnedFetch ?? pinnedNodeFetch)(u, { method: 'POST', headers, body, redirect: 'manual', signal }, addrs[0]!);
    return { status: res.status };
  }
}
