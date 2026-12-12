import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { LlmBudget, llmBudgetLimitsFromEnv, DEFAULT_LLM_BUDGET_LIMITS } from '../../src/llm/budget.js';
import { InMemoryLlmCallLog } from '../../src/llm/call-log.js';
import { LlmGatewayImpl } from '../../src/llm/gateway.js';
import { registerLlmBudgetRoute } from '../../src/llm/routes.js';
import { providersFromEnv } from '../../src/llm/wiring.js';
import { LlmError, type LlmCallRequest, type LlmProvider } from '../../src/llm/types.js';
import { InMemoryCounterStore } from '../../src/safety/counter-store.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { validateMeta } from '../../src/audit/meta.js';

const req: LlmCallRequest = { agentId: 'agent-a', messages: [{ role: 'user', content: 'x' }], taint: 'internal', piiDetected: false };
const limits = { dailyTokens: 100, monthlyTokens: 250, dailyCostMinor: 1000, monthlyCostMinor: 5000 };

function setup(l = limits) {
  let t = new Date('2026-11-30T10:00:00Z');
  const clock = { now: () => t, nowMs: () => t.getTime() };
  const audit = new FakeAuditSink();
  const budget = new LlmBudget({ store: new InMemoryCounterStore(clock), clock, maxCallsPerAgentPerDay: 100, limits: l, audit });
  const provider: LlmProvider = {
    name: 'ollama',
    complete: async () => ({ text: 'ok', provider: 'ollama', model: 'm', tokensIn: 30, tokensOut: 30, costMinor: 10, currency: 'PLN', latencyMs: 1 }),
  };
  const gateway = new LlmGatewayImpl({
    providers: [provider],
    budget,
    log: new InMemoryLlmCallLog(),
    processors: async () => [],
    clock,
  });
  return { budget, gateway, audit, setNow: (d: string) => (t = new Date(d)) };
}

describe('LlmBudget limity globalne', () => {
  it('sumuje zużycie i blokuje po przekroczeniu dziennego limitu tokenów, z audytem', async () => {
    const { gateway, budget, audit } = setup();
    await gateway.complete(req); // 60
    await gateway.complete(req); // 120 >= 100
    expect((await budget.usage()).daily).toEqual({ tokens: 120, costMinor: 20 });
    const err = await gateway.complete(req).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).actionable.code).toBe('BUDGET_EXCEEDED');
    expect(audit.entries).toHaveLength(1);
    expect(audit.entries[0]?.action).toBe('llm.budget.exceeded');
    expect(audit.entries[0]?.meta).toMatchObject({ rule: 'tokens_day', result: 'denied' });
    expect(() => validateMeta(audit.entries[0]?.meta)).not.toThrow();
  });

  it('dzienny licznik resetuje się następnego dnia (Warsaw), miesięczny nie', async () => {
    const { gateway, budget, setNow } = setup();
    await gateway.complete(req);
    await gateway.complete(req);
    setNow('2026-12-01T10:00:00Z');
    expect((await budget.usage()).daily.tokens).toBe(0);
    expect((await budget.usage()).monthly.tokens).toBe(0); // nowy miesiąc
    await gateway.complete(req);
    setNow('2026-12-02T10:00:00Z');
    await gateway.complete(req);
    await gateway.complete(req);
    expect((await budget.usage()).monthly.tokens).toBe(180);
    setNow('2026-12-03T10:00:00Z');
    await gateway.complete(req); // 180 < 250
    await gateway.complete(req); // 240 < 250, po wywołaniu 300
    await expect(gateway.complete(req)).rejects.toMatchObject({ actionable: { code: 'BUDGET_EXCEEDED' } });
  });

  it('limit kosztu blokuje niezależnie od tokenów', async () => {
    const { gateway, audit } = setup({ ...limits, dailyTokens: 10_000, dailyCostMinor: 15 });
    await gateway.complete(req);
    await gateway.complete(req);
    await expect(gateway.complete(req)).rejects.toBeInstanceOf(LlmError);
    expect(audit.entries[0]?.meta).toMatchObject({ rule: 'cost_day' });
  });
});

describe('llmBudgetLimitsFromEnv', () => {
  it('bez env daje domyślne konserwatywne', () => {
    expect(llmBudgetLimitsFromEnv({})).toEqual(DEFAULT_LLM_BUDGET_LIMITS);
  });
  it('czyta env, PLN na grosze, ignoruje śmieci', () => {
    const l = llmBudgetLimitsFromEnv({ LLM_BUDGET_DAILY_TOKENS: '500', LLM_BUDGET_MONTHLY_PLN: '12.5', LLM_BUDGET_DAILY_PLN: 'abc', LLM_BUDGET_MONTHLY_TOKENS: '-1' });
    expect(l.dailyTokens).toBe(500);
    expect(l.monthlyCostMinor).toBe(1250);
    expect(l.dailyCostMinor).toBe(DEFAULT_LLM_BUDGET_LIMITS.dailyCostMinor);
    expect(l.monthlyTokens).toBe(DEFAULT_LLM_BUDGET_LIMITS.monthlyTokens);
  });
  it('providersFromEnv: pusto bez env, Ollama gdy ustawiony', () => {
    expect(providersFromEnv({})).toHaveLength(0);
    expect(providersFromEnv({ LLM_OLLAMA_URL: 'http://x' }).map((p) => p.name)).toEqual(['ollama']);
  });
});

describe('GET /api/v1/llm/budget', () => {
  async function call(role: 'admin' | 'viewer' | null) {
    const { budget, gateway } = setup();
    await gateway.complete(req);
    const app = Fastify();
    registerLlmBudgetRoute(app, { budget, authenticate: async () => (role ? { id: 'u1', role } : undefined) });
    return app.inject({ method: 'GET', url: '/api/v1/llm/budget' });
  }
  it('admin dostaje zużycie i limity', async () => {
    const res = await call('admin');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      usage: { daily: { tokens: 60, costMinor: 10 } },
      limits: { daily_tokens: 100, monthly_cost_minor: 5000, calls_per_agent_per_day: 100 },
    });
  });
  it('401 bez sesji, 403 dla nie-admina', async () => {
    expect((await call(null)).statusCode).toBe(401);
    expect((await call('viewer')).statusCode).toBe(403);
  });
});
