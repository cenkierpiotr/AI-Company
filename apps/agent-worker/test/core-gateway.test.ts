import { describe, expect, it } from 'vitest';
import { CoreFirstLlmGateway, CoreLlmGateway, CoreRouteUnavailableError } from '../src/llm/core-gateway.js';
import { StaticDpaRegistry } from '../src/llm/dpa-registry.js';
import { FakeLlmGateway, type LlmGateway } from '../src/llm/gateway.js';
import { createWorkerLlmFromEnv } from '../src/llm/http-gateway.js';

const clock = { now: () => new Date('2026-12-07T10:00:00Z'), nowMs: () => 0 };
const req = {
  taskId: 't1',
  history: [
    { role: 'system' as const, content: 'S', taint: 'trusted' as const },
    { role: 'user' as const, content: 'hej', taint: 'untrusted' as const },
    { role: 'tool' as const, content: 'wynik', taint: 'untrusted' as const },
  ],
};
const json = (b: unknown, status = 200): Response => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });

describe('CoreLlmGateway (W2: worker przez bramę rdzenia)', () => {
  it('wysyła agent_id, task_id, taint i wiadomości z tokenem serwisowym', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const g = new CoreLlmGateway({
      baseUrl: 'http://core:3000',
      token: 'tok',
      agentId: 'a-1',
      fetchImpl: async (u, init) => {
        seen = { url: String(u), init: init ?? {} };
        return json({ text: '{"kind":"final","text":"ok"}' });
      },
    });
    expect(await g.complete(req)).toContain('final');
    expect(seen?.url).toBe('http://core:3000/api/v1/llm/complete');
    expect((seen?.init.headers as Record<string, string>)['authorization']).toBe('Bearer tok');
    const b = JSON.parse(String(seen?.init.body)) as { agent_id: string; task_id: string; taint: string; messages: Array<{ role: string; content: string }> };
    expect(b).toMatchObject({ agent_id: 'a-1', task_id: 't1', taint: 'untrusted' });
    expect(b.messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(b.messages[1]!.content).toContain('wynik narzędzia');
  });
  it('404 = trasa niedostępna; budżet i inne odmowy to zwykłe błędy (bez obejścia)', async () => {
    const mk = (res: () => Response) => new CoreLlmGateway({ baseUrl: 'http://core', token: 't', agentId: 'a', fetchImpl: async () => res() });
    await expect(mk(() => json({}, 404)).complete(req)).rejects.toBeInstanceOf(CoreRouteUnavailableError);
    await expect(mk(() => json({ code: 'BUDGET_EXCEEDED' }, 429)).complete(req)).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
    await expect(mk(() => json({ code: 'PROCESSOR_NOT_AUTHORIZED' }, 403)).complete(req)).rejects.toMatchObject({ code: 'PROVIDER_ERROR', status: 403 });
  });
});

describe('CoreFirstLlmGateway', () => {
  const direct = (): LlmGateway & { n: number } => {
    const d = {
      n: 0,
      async complete() {
        d.n++;
        return 'direct';
      },
    };
    return d;
  };
  it('rdzeń działa: bez użycia ścieżki bezpośredniej', async () => {
    const d = direct();
    const g = new CoreFirstLlmGateway(new FakeLlmGateway(['core']), d);
    expect(await g.complete(req)).toBe('core');
    expect(d.n).toBe(0);
  });
  it('tylko 404 trasy otwiera ścieżkę bezpośrednią (z ostrzeżeniem i pamięcią); odmowy rdzenia propagują się', async () => {
    const d = direct();
    const warns: string[] = [];
    let t = 0;
    let hits = 0;
    const core: LlmGateway = {
      async complete() {
        hits++;
        throw new CoreRouteUnavailableError('404');
      },
    };
    const g = new CoreFirstLlmGateway(core, d, () => t, 1000, (m) => warns.push(m));
    expect(await g.complete(req)).toBe('direct');
    expect(await g.complete(req)).toBe('direct');
    expect(hits).toBe(1);
    expect(warns).toHaveLength(1);
    t = 2000;
    await g.complete(req);
    expect(hits).toBe(2);
    const refusing: LlmGateway = {
      async complete() {
        throw new Error('BUDGET');
      },
    };
    const d2 = direct();
    await expect(new CoreFirstLlmGateway(refusing, d2).complete(req)).rejects.toThrow('BUDGET');
    expect(d2.n).toBe(0);
  });
});

describe('createWorkerLlmFromEnv: ACOS_LLM_ROUTE', () => {
  const core = { baseUrl: 'http://core:3000', token: 't', agentId: 'a' };
  const env = { ACOS_LLM_PROVIDER: 'anthropic', ACOS_LLM_API_KEY: 'k', ACOS_LLM_MODEL: 'm' };
  it('core: tylko brama rdzenia, bez klucza dostawcy; bez core to błąd', () => {
    expect(createWorkerLlmFromEnv({ ACOS_LLM_ROUTE: 'core' }, clock, { core })).toBeInstanceOf(CoreLlmGateway);
    expect(() => createWorkerLlmFromEnv({ ACOS_LLM_ROUTE: 'core' }, clock)).toThrow(/core/);
  });
  it('auto z dostawcą: rdzeń pierwszy; fake zostaje fake; direct pomija rdzeń; zła wartość = błąd', () => {
    const deps = { core, dpa: new StaticDpaRegistry(['anthropic']) };
    expect(createWorkerLlmFromEnv(env, clock, deps)).toBeInstanceOf(CoreFirstLlmGateway);
    expect(createWorkerLlmFromEnv({ ...env, ACOS_LLM_ROUTE: 'direct' }, clock, deps)).not.toBeInstanceOf(CoreFirstLlmGateway);
    expect(createWorkerLlmFromEnv({}, clock, { core })).toBeInstanceOf(FakeLlmGateway);
    expect(() => createWorkerLlmFromEnv({ ACOS_LLM_ROUTE: 'x' }, clock)).toThrow(/ACOS_LLM_ROUTE/);
  });
  it('produkcja + auto + rdzeń: tylko brama rdzenia (bez obejścia llm_calls i budżetu); direct jawnie nadal możliwy', () => {
    const deps = { core, dpa: new StaticDpaRegistry(['anthropic']) };
    const prod = { ...env, NODE_ENV: 'production' };
    expect(createWorkerLlmFromEnv(prod, clock, deps)).toBeInstanceOf(CoreLlmGateway);
    expect(createWorkerLlmFromEnv({ ...prod, ACOS_LLM_ROUTE: 'direct' }, clock, deps)).not.toBeInstanceOf(CoreLlmGateway);
  });
});
