import { describe, expect, it, vi } from 'vitest';
import { providersFromEnv } from '../../src/llm/wiring.js';
import { isCoreLlmGatewayEnabled } from '../../src/llm/complete-route.js';
import { anthropicProvider } from '../../src/llm/providers/anthropic.js';
import { resolveProcessorEntries } from '../../src/compliance/processors.js';

const req = { agentId: 'a', taint: 'trusted' as const, piiDetected: false, messages: [{ role: 'system' as const, content: 'sys' }, { role: 'user' as const, content: 'cześć' }] };

describe('dostawca anthropic w rdzeniu (audyt v3, P1-5)', () => {
  it('wysyła Messages API z kluczem w nagłówku i zwraca zużycie', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ model: 'm1', content: [{ type: 'text', text: 'odp' }], usage: { input_tokens: 3, output_tokens: 4 } }), { status: 200 }));
    const p = anthropicProvider({ baseUrl: 'https://api.anthropic.com/', apiKey: 'k', model: 'm1', fetchImpl: f as unknown as typeof fetch });
    const r = await p.complete(req);
    expect(p.name).toBe('anthropic');
    expect(r).toMatchObject({ text: 'odp', provider: 'anthropic', tokensIn: 3, tokensOut: 4 });
    const [url, init] = f.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }];
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(init.headers['x-api-key']).toBe('k');
    const body = JSON.parse(init.body);
    expect(body.system).toBe('sys');
    expect(body.messages).toEqual([{ role: 'user', content: 'cześć' }]);
  });
  it('błąd HTTP to ProviderError ze statusem', async () => {
    const f = vi.fn(async () => new Response('x', { status: 529 }));
    const p = anthropicProvider({ baseUrl: 'https://a', apiKey: 'k', model: 'm', fetchImpl: f as unknown as typeof fetch });
    await expect(p.complete(req)).rejects.toMatchObject({ status: 529 });
  });
  it('providersFromEnv i flaga bramy uwzględniają anthropic', () => {
    const env = { LLM_ANTHROPIC_API_KEY: 'k', LLM_ANTHROPIC_MODEL: 'm' };
    expect(providersFromEnv(env).map((p) => p.name)).toEqual(['anthropic']);
    expect(isCoreLlmGatewayEnabled(env)).toBe(true);
  });
  it('rejestr processors: nazwa anthropic mapuje się na dostawcę anthropic', () => {
    expect(resolveProcessorEntries([{ id: '1', name: 'Anthropic', dpaSignedAt: '2026-01-01', scope: 'llm' }])).toEqual([{ provider: 'anthropic', dpa_signed_at: '2026-01-01', scope: 'llm' }]);
  });
});
