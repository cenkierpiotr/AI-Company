import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { LlmBudget } from '../../src/llm/budget.js';
import { InMemoryLlmCallLog } from '../../src/llm/call-log.js';
import { isCoreLlmGatewayEnabled, registerLlmCompleteRoute } from '../../src/llm/complete-route.js';
import { LlmGatewayImpl } from '../../src/llm/gateway.js';
import type { LlmProvider, LlmProviderName } from '../../src/llm/types.js';
import { InMemoryCounterStore } from '../../src/safety/counter-store.js';

const clock = { now: () => new Date('2026-12-07T10:00:00Z') };
const provider = (name: LlmProviderName): LlmProvider =>
  ({ name, complete: vi.fn(async () => ({ text: 'odp', provider: name, model: 'm', tokensIn: 1, tokensOut: 1, costMinor: 1, currency: 'PLN', latencyMs: 1 })) }) as unknown as LlmProvider;

function mk(role: 'admin' | 'viewer' | null, providers: LlmProvider[], processors: Array<{ provider: LlmProviderName; dpa_signed_at: string | null }> = []) {
  const log = new InMemoryLlmCallLog();
  const gateway = new LlmGatewayImpl({
    providers,
    budget: new LlmBudget({ store: new InMemoryCounterStore(clock), clock, maxCallsPerAgentPerDay: 100 }),
    log,
    processors: async () => processors,
  });
  const app = buildApp({
    checks: { postgres: async () => undefined, nats: async () => undefined },
    register: (a) => registerLlmCompleteRoute(a, { gateway, authenticate: async () => (role ? { id: 'u', role } : undefined) }),
  });
  return { app, log };
}
const msg = (content: string) => ({ agent_id: 'agent-a', messages: [{ role: 'user', content }] });
const url = '/api/v1/llm/complete';

describe('trasa bramy LLM rdzenia (ACOS_LLM_CORE_GATEWAY_ENABLED)', () => {
  it('flaga: tylko dokładnie 1', () => {
    expect(isCoreLlmGatewayEnabled({})).toBe(false);
    expect(isCoreLlmGatewayEnabled({ ACOS_LLM_CORE_GATEWAY_ENABLED: '1' })).toBe(true);
    // Bez ustawienia: wlaczona, gdy rdzen ma dostawce; jawne 0 wylacza.
    expect(isCoreLlmGatewayEnabled({ LLM_OLLAMA_URL: 'http://ollama:11434' })).toBe(true);
    expect(isCoreLlmGatewayEnabled({ LLM_OLLAMA_URL: 'http://ollama:11434', ACOS_LLM_CORE_GATEWAY_ENABLED: '0' })).toBe(false);
    expect(isCoreLlmGatewayEnabled({ LLM_CODIX_URL: 'http://c' })).toBe(false);
  });
  it('prompt bez PII przechodzi', async () => {
    const s = mk('admin', [provider('gemini')]);
    const r = await s.app.inject({ method: 'POST', url, payload: msg('Cześć') });
    expect(r.statusCode).toBe(200);
    expect(r.json().text).toBe('odp');
  });
  it('prompt z PII do dostawcy zewnętrznego bez DPA: odmowa (fail-closed), dostawca niewywołany', async () => {
    const p = provider('gemini');
    const s = mk('admin', [p]);
    const r = await s.app.inject({ method: 'POST', url, payload: msg('Mail: jan.kowalski@example.com') });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(r.json())).toContain('PROCESSOR_NOT_AUTHORIZED');
    expect(p.complete).not.toHaveBeenCalled();
  });
  it('PII + podpisane DPA lub lokalny Ollama: przechodzi', async () => {
    const ok1 = mk('admin', [provider('gemini')], [{ provider: 'gemini', dpa_signed_at: '2026-11-01T00:00:00Z' }]);
    expect((await ok1.app.inject({ method: 'POST', url, payload: msg('Mail: jan.kowalski@example.com') })).statusCode).toBe(200);
    const ok2 = mk('admin', [provider('ollama')]);
    expect((await ok2.app.inject({ method: 'POST', url, payload: msg('Mail: jan.kowalski@example.com') })).statusCode).toBe(200);
  });
  it('token serwisowy agenta: tylko dla własnego agent_id', async () => {
    const gateway = new LlmGatewayImpl({
      providers: [provider('ollama')],
      budget: new LlmBudget({ store: new InMemoryCounterStore(clock), clock, maxCallsPerAgentPerDay: 100 }),
      log: new InMemoryLlmCallLog(),
      processors: async () => [],
    });
    const app = buildApp({
      checks: { postgres: async () => undefined, nats: async () => undefined },
      register: (a) => registerLlmCompleteRoute(a, { gateway, authenticate: async () => undefined, authenticateService: async () => ({ agentId: 'agent-a' }) }),
    });
    expect((await app.inject({ method: 'POST', url, payload: msg('Cześć') })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url, payload: { ...msg('Cześć'), agent_id: 'agent-b' } })).statusCode).toBe(403);
  });
  it('401 i 403', async () => {
    expect((await mk(null, []).app.inject({ method: 'POST', url, payload: msg('x') })).statusCode).toBe(401);
    expect((await mk('viewer', []).app.inject({ method: 'POST', url, payload: msg('x') })).statusCode).toBe(403);
  });
});
