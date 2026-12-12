import { describe, expect, it } from 'vitest';
import { assertResolvedAddress, createSafeHttpClient, parseHostAllowlist, ssrfPolicyFromEnv, type PinnedFetch } from '../../src/channels/telephony/security.js';

const prod = ssrfPolicyFromEnv({ NODE_ENV: 'production' });
const allow = parseHostAllowlist('pbx.example.com');
const ok: PinnedFetch = async () => new Response('ok');
const unused = (async () => {
  throw new Error('unpinned fetch must not be used');
}) as typeof fetch;

describe('P-01 telefonia: DNS rebinding (resolver + pinowanie IP)', () => {
  it('publiczny adres: laczy sie z przypietym IP', async () => {
    const pinned: string[] = [];
    const pf: PinnedFetch = async (_u, _i, addr) => (pinned.push(addr), new Response('ok'));
    const c = createSafeHttpClient(allow, unused, prod, { resolver: async () => ['93.184.216.34'], pinnedFetch: pf });
    expect((await c({ method: 'GET', url: 'https://pbx.example.com/x' })).status).toBe(200);
    expect(pinned).toEqual(['93.184.216.34']);
  });

  it('rebinding: pierwszy publiczny, drugi prywatny; drugie zapytanie odrzucone, brak polaczenia', async () => {
    const answers = [['93.184.216.34'], ['10.0.0.5']];
    let i = 0;
    let connects = 0;
    const pf: PinnedFetch = async () => (connects++, new Response('ok'));
    const c = createSafeHttpClient(allow, unused, prod, { resolver: async () => answers[i++]!, pinnedFetch: pf });
    expect((await c({ method: 'GET', url: 'https://pbx.example.com/a' })).status).toBe(200);
    await expect(c({ method: 'GET', url: 'https://pbx.example.com/b' })).rejects.toThrow(/private_range/);
    expect(connects).toBe(1);
  });

  it.each([
    ['127.0.0.1', /loopback/],
    ['169.254.169.254', /loopback_or_metadata/],
    ['0.0.0.0', /loopback/],
    ['::1', /loopback/],
    ['0:0:0:0:0:0:0:1', /loopback/],
    ['fe80::1', /loopback/],
    ['::ffff:169.254.169.254', /loopback/],
    ['::ffff:10.0.0.1', /private_range/],
    ['fd00::1', /private_range/],
    ['192.168.1.1', /private_range/],
  ])('blokuje adres %s', (addr, re) => {
    expect(() => assertResolvedAddress(addr, prod)).toThrow(re);
  });

  it('jeden zly adres w odpowiedzi round-robin odrzuca calosc; pusta odpowiedz tez', async () => {
    const mk = (a: string[]) => createSafeHttpClient(allow, unused, prod, { resolver: async () => a, pinnedFetch: ok });
    await expect(mk(['93.184.216.34', '169.254.169.254']).call(null, { method: 'GET', url: 'https://pbx.example.com/' })).rejects.toThrow(/ssrf_blocked/);
    await expect(mk([])({ method: 'GET', url: 'https://pbx.example.com/' })).rejects.toThrow(/dns_no_address/);
    await expect(mk(['not-an-ip'])({ method: 'GET', url: 'https://pbx.example.com/' })).rejects.toThrow(/bad_resolved_address/);
  });

  it('poza produkcja (allowPrivate) adres prywatny przechodzi, loopback nadal nie', async () => {
    const dev = ssrfPolicyFromEnv({});
    expect(() => assertResolvedAddress('10.0.0.5', dev)).not.toThrow();
    expect(() => assertResolvedAddress('127.0.0.1', dev)).toThrow(/loopback/);
  });
});
