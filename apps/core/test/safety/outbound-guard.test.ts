import { describe, expect, it } from 'vitest';
import { codixProvider } from '../../src/llm/providers/codix.js';
import { providersFromEnv } from '../../src/llm/wiring.js';
import { outboundFetchFromEnv, outboundGuardActive } from '../../src/safety/outbound-guard.js';

const PROD = { NODE_ENV: 'production' };
const ok = (): Promise<Response> => Promise.resolve(new Response('{}', { status: 200 }));

function mk(env: Record<string, string | undefined>, map: Record<string, string[]>) {
  const pinned: string[] = [];
  const plain: string[] = [];
  const f = outboundFetchFromEnv(env, {
    resolver: async (h) => map[h] ?? [],
    pinnedFetch: async (_u, _i, addr) => {
      pinned.push(addr);
      return ok();
    },
    plainFetch: (async (u: string | URL | Request) => {
      plain.push(String(u));
      return ok();
    }) as typeof fetch,
  });
  return { f, pinned, plain };
}

describe('outbound-guard', () => {
  it('poza produkcja: zwykly fetch, bez DNS (lokalne adresy dev dzialaja)', async () => {
    const { f, pinned, plain } = mk({}, {});
    expect(outboundGuardActive({})).toBe(false);
    await f('http://localhost:4141/v1/chat/completions', { method: 'POST' });
    expect(plain).toHaveLength(1);
    expect(pinned).toHaveLength(0);
  });

  it('produkcja: host publiczny po https jest przypiety do zwalidowanego adresu', async () => {
    const { f, pinned } = mk(PROD, { 'api.example.com': ['93.184.216.34'] });
    await f('https://api.example.com/x', { method: 'POST' });
    expect(pinned).toEqual(['93.184.216.34']);
  });

  it('produkcja: rebinding (jeden zly adres z DNS) odrzuca calosc', async () => {
    const { f, pinned } = mk(PROD, { 'evil.example.com': ['93.184.216.34', '10.0.0.5'] });
    await expect(f('https://evil.example.com/x', { method: 'POST' })).rejects.toThrow('ssrf_blocked:private_range');
    expect(pinned).toHaveLength(0);
  });

  it.each([
    ['https://127.0.0.1/x', 'ssrf_blocked:loopback_or_metadata'],
    ['https://169.254.169.254/latest', 'ssrf_blocked:loopback_or_metadata'],
    ['https://10.1.2.3/x', 'ssrf_blocked:private_range'],
    ['https://100.64.0.7:3535/x', 'ssrf_blocked:cgnat'],
    ['http://api.example.com/x', 'ssrf_blocked:https_required'],
    ['ftp://api.example.com/x', 'ssrf_blocked:bad_scheme'],
    ['https://user:pw@api.example.com/x', 'ssrf_blocked:userinfo'],
  ])('produkcja: blokuje %s', async (url, code) => {
    const { f } = mk(PROD, { 'api.example.com': ['93.184.216.34'] });
    await expect(f(url, { method: 'POST' })).rejects.toThrow(code);
  });

  it('allowlista z ENV: host CGNAT (Omnius w sieci CGNAT) dozwolony po http, inny dalej zablokowany', async () => {
    const env = { ...PROD, ACOS_OUTBOUND_ALLOWED_HOSTS: '100.64.0.7:3535, omnius.internal' };
    const { f, pinned } = mk(env, { 'omnius.internal': ['10.8.0.4'] });
    await f('http://100.64.0.7:3535/api/jobs/batch-query', { method: 'POST' });
    await f('http://omnius.internal/x', { method: 'POST' });
    expect(pinned).toEqual(['100.64.0.7', '10.8.0.4']);
    await expect(f('http://100.64.0.8:3535/x', { method: 'POST' })).rejects.toThrow('ssrf_blocked:cgnat');
  });

  it('allowlista nie zdejmuje blokady metadanych ani loopbacku po DNS', async () => {
    const env = { ...PROD, ACOS_OUTBOUND_ALLOWED_HOSTS: 'sneaky.example.com' };
    const { f } = mk(env, { 'sneaky.example.com': ['169.254.169.254'] });
    await expect(f('https://sneaky.example.com/x', { method: 'POST' })).rejects.toThrow('ssrf_blocked:loopback_or_metadata');
  });

  it('jawnie dopuszczony loopback idzie zwyklym fetchem bez DNS', async () => {
    const { f, plain } = mk({ ...PROD, ACOS_OUTBOUND_ALLOWED_HOSTS: 'localhost:4141' }, {});
    await f('http://localhost:4141/v1/chat/completions', { method: 'POST' });
    expect(plain).toHaveLength(1);
  });

  it('ACOS_OUTBOUND_ALLOW_PRIVATE=1: prywatne dozwolone (takze http), http do zewnetrznego nadal nie', async () => {
    const { f, pinned } = mk({ ...PROD, ACOS_OUTBOUND_ALLOW_PRIVATE: '1' }, { 'lan.example.com': ['192.168.1.10'], 'api.example.com': ['93.184.216.34'] });
    await f('https://lan.example.com/x', { method: 'POST' });
    await f('http://lan.example.com/x', { method: 'POST' });
    expect(pinned).toEqual(['192.168.1.10', '192.168.1.10']);
    await expect(f('http://api.example.com/x', { method: 'POST' })).rejects.toThrow('ssrf_blocked:https_required');
  });

  it('ACOS_OUTBOUND_GUARD=1 wymusza strazznika poza produkcja', async () => {
    const { f } = mk({ ACOS_OUTBOUND_GUARD: '1' }, {});
    await expect(f('http://127.0.0.1:1/x', { method: 'POST' })).rejects.toThrow('ssrf_blocked');
  });

  it('dostawca codiX uzywa strazznika (wstrzykniety fetchImpl), providersFromEnv nadal dziala', async () => {
    const { f } = mk(PROD, {});
    const p = codixProvider({ baseUrl: 'https://10.0.0.9/v1', apiKey: 'k', model: 'pro', fetchImpl: f });
    await expect(p.complete({ messages: [{ role: 'user', content: 'x' }] } as never)).rejects.toThrow('ssrf_blocked:private_range');
    expect(providersFromEnv({ ...PROD, LLM_CODIX_URL: 'https://a', LLM_CODIX_API_KEY: 'k' }).map((x) => x.name)).toEqual(['codix']);
  });
});
