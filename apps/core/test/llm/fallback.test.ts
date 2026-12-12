import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { LlmBudget } from '../../src/llm/budget.js';
import { InMemoryLlmCallLog } from '../../src/llm/call-log.js';
import { LlmGatewayImpl } from '../../src/llm/gateway.js';
import { ProviderError, type LlmCallRequest, type LlmProvider, type LlmProviderName } from '../../src/llm/types.js';
import { InMemoryCounterStore } from '../../src/safety/counter-store.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => JSON.parse(readFileSync(join(here, 'fixtures', `${name}.json`), 'utf8')) as Record<string, unknown>;

const clock = { now: () => new Date('2026-11-30T10:00:00Z') };
const req: LlmCallRequest = {
  agentId: 'agent-a',
  messages: [{ role: 'user', content: 'Cześć' }],
  taint: 'internal',
  piiDetected: false,
};

function fakeProvider(name: LlmProviderName, impl: () => Promise<unknown>): LlmProvider & { calls: number } {
  const p = {
    name,
    calls: 0,
    complete: vi.fn(async () => {
      p.calls += 1;
      return impl() as never;
    }),
  };
  return p as unknown as LlmProvider & { calls: number };
}

function build(providers: LlmProvider[], processors: Array<{ provider: LlmProviderName; dpa_signed_at: string | null }> = []) {
  const log = new InMemoryLlmCallLog();
  const gateway = new LlmGatewayImpl({
    providers,
    budget: new LlmBudget({ store: new InMemoryCounterStore(clock), clock, maxCallsPerAgentPerDay: 100 }),
    log,
    processors: async () => processors,
  });
  return { gateway, log };
}

const result = (name: LlmProviderName, text: string) => ({
  text,
  provider: name,
  model: 'test-model',
  tokensIn: 1,
  tokensOut: 1,
  costMinor: 0,
  currency: 'PLN' as const,
  latencyMs: 5,
});

describe('LlmGatewayImpl fallback', () => {
  it('429 u codix -> gemini odpowiada; log: fallback + ok', async () => {
    const codix = fakeProvider('codix', async () => {
      throw new ProviderError(fixture('codix-429')._status as number, 'rate limited');
    });
    const gemini = fakeProvider('gemini', async () => result('gemini', 'Odpowiedź z Gemini'));
    const { gateway, log } = build([codix, gemini]);

    const out = await gateway.complete(req);

    expect(out.provider).toBe('gemini');
    expect(log.rows.map((r) => [r.provider, r.status])).toEqual([
      ['codix', 'fallback'],
      ['gemini', 'ok'],
    ]);
  });

  it('500 u codix -> fallback na gemini', async () => {
    const codix = fakeProvider('codix', async () => {
      throw new ProviderError(500, 'boom');
    });
    const gemini = fakeProvider('gemini', async () => result('gemini', 'ok'));
    const { gateway, log } = build([codix, gemini]);
    await gateway.complete(req);
    expect(log.rows[0]?.status).toBe('fallback');
  });

  it('400 u codix -> rzut bez fallbacku, wiersz error, gemini nie wywołany', async () => {
    const codix = fakeProvider('codix', async () => {
      throw new ProviderError(400, 'bad request');
    });
    const gemini = fakeProvider('gemini', async () => result('gemini', 'ok'));
    const { gateway, log } = build([codix, gemini]);
    await expect(gateway.complete(req)).rejects.toThrow();
    expect(log.rows.map((r) => r.status)).toEqual(['error']);
    expect(gemini.calls).toBe(0);
  });

  it('wszyscy dostawcy 429 -> UNAVAILABLE', async () => {
    const codix = fakeProvider('codix', async () => {
      throw new ProviderError(429, 'rate');
    });
    const gemini = fakeProvider('gemini', async () => {
      throw new ProviderError(429, 'rate');
    });
    const { gateway } = build([codix, gemini]);
    await expect(gateway.complete(req)).rejects.toMatchObject({ actionable: { code: 'UNAVAILABLE' } });
  });

  it('PII + tylko gemini bez DPA -> blocked_gate, rzut PROCESSOR_NOT_AUTHORIZED, gemini nie wywołany', async () => {
    const gemini = fakeProvider('gemini', async () => result('gemini', 'ok'));
    const { gateway, log } = build([gemini], [{ provider: 'gemini', dpa_signed_at: null }]);
    await expect(gateway.complete({ ...req, piiDetected: true })).rejects.toMatchObject({
      actionable: { code: 'PROCESSOR_NOT_AUTHORIZED' },
    });
    expect(log.rows.map((r) => r.status)).toEqual(['blocked_gate']);
    expect(gemini.calls).toBe(0);
  });

  it('PII + codix bez DPA + ollama -> wynik z ollama (ollama odpowiada fixture)', async () => {
    const codix = fakeProvider('codix', async () => result('codix', 'x'));
    const ollama = fakeProvider('ollama', async () => ({ ...result('ollama', String((fixture('ollama-ok') as { message: { content: string } }).message.content)) }));
    const { gateway } = build([codix, ollama], [{ provider: 'codix', dpa_signed_at: null }]);
    const out = await gateway.complete({ ...req, piiDetected: true });
    expect(out.provider).toBe('ollama');
    expect(codix.calls).toBe(0);
  });
});

describe('fallback przy awarii sieci', () => {
  it.each([
    ['fetch failed', Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })],
    ['timeout', Object.assign(new Error('x'), { name: 'TimeoutError' })],
    ['ETIMEDOUT', Object.assign(new Error('x'), { code: 'ETIMEDOUT' })],
  ])('%s przechodzi do kolejnego dostawcy', async (_n, err) => {
    const a = fakeProvider('codix', async () => {
      throw err;
    });
    const b = fakeProvider('ollama', async () => ({ text: 'ok', model: 'm', tokensIn: 1, tokensOut: 1, costMinor: 0, latencyMs: 1, provider: 'ollama' }));
    const { gateway } = build([a, b]);
    const out = await gateway.complete(req);
    expect(out.text).toBe('ok');
    expect(a.calls).toBe(1);
    expect(b.calls).toBe(1);
  });
  it('blad 4xx i zwykly Error nie wywoluja fallbacku', async () => {
    const a = fakeProvider('codix', async () => {
      throw new ProviderError(400, 'zle zadanie');
    });
    const b = fakeProvider('ollama', async () => ({}));
    const { gateway } = build([a, b]);
    await expect(gateway.complete(req)).rejects.toThrow();
    expect(b.calls).toBe(0);
  });
});
