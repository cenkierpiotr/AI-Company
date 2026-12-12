import { afterEach, describe, expect, it } from 'vitest';
import { LlmBudget } from '../../src/llm/budget.js';
import { InMemoryLlmCallLog } from '../../src/llm/call-log.js';
import { LlmGatewayImpl } from '../../src/llm/gateway.js';
import { priceBookFromEnv } from '../../src/llm/pricing.js';
import type { LlmCallRequest } from '../../src/llm/types.js';
import { providersFromEnv } from '../../src/llm/wiring.js';
import { InMemoryCounterStore } from '../../src/safety/counter-store.js';

const req: LlmCallRequest = { agentId: 'a', messages: [{ role: 'user', content: 'x' }], taint: 'internal', piiDetected: false };
const orig = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = orig;
});

describe('cennik LLM i limit PLN', () => {
  it('limit PLN blokuje po przekroczeniu kosztu liczonego z cennika (codix, mock HTTP)', async () => {
    const env = {
      LLM_CODIX_URL: 'http://codix.test/v1',
      LLM_CODIX_API_KEY: 'k',
      LLM_CODIX_MODEL: 'pro',
      LLM_PRICING_JSON: '{"pro":{"inPerMTok":1,"outPerMTok":1,"currency":"USD"}}',
      LLM_USD_PLN_RATE: '4',
    };
    // 1 mln tokenów po 1 USD = 4 PLN = 400 gr za wywołanie
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ model: 'pro', choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 500_000, completion_tokens: 500_000 } }), {
        status: 200,
      })) as unknown as typeof fetch;
    const clock = { now: () => new Date('2026-12-07T10:00:00Z'), nowMs: () => 0 };
    const budget = new LlmBudget({
      store: new InMemoryCounterStore(clock),
      clock,
      maxCallsPerAgentPerDay: 100,
      limits: { dailyTokens: 1e12, monthlyTokens: 1e12, dailyCostMinor: 500, monthlyCostMinor: 1e9 },
    });
    const gateway = new LlmGatewayImpl({
      providers: providersFromEnv(env, priceBookFromEnv(env)),
      budget,
      log: new InMemoryLlmCallLog(),
      processors: async () => [],
      clock,
    });
    await gateway.complete(req);
    await gateway.complete(req);
    expect((await budget.usage()).daily.costMinor).toBe(800);
    await expect(gateway.complete(req)).rejects.toMatchObject({ actionable: { code: 'BUDGET_EXCEEDED' } });
  });
});
