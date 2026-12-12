import { describe, expect, it } from 'vitest';
import { LlmBudget } from '../../src/llm/budget.js';
import { InMemoryCounterStore } from '../../src/safety/counter-store.js';

function makeClock(iso: string) {
  let t = new Date(iso).getTime();
  return {
    now: () => new Date(t),
    set: (next: string) => {
      t = new Date(next).getTime();
    },
  };
}

describe('LlmBudget', () => {
  it('limit 2 wywołań: trzecie rzuca BUDGET_EXCEEDED', async () => {
    const clock = makeClock('2026-11-30T10:00:00Z');
    const budget = new LlmBudget({
      store: new InMemoryCounterStore(clock),
      clock,
      maxCallsPerAgentPerDay: 2,
    });
    await budget.consume('agent-a');
    await budget.consume('agent-a');
    await expect(budget.consume('agent-a')).rejects.toMatchObject({
      actionable: { code: 'BUDGET_EXCEEDED' },
    });
  });

  it('każdy agent ma osobny licznik', async () => {
    const clock = makeClock('2026-11-30T10:00:00Z');
    const budget = new LlmBudget({
      store: new InMemoryCounterStore(clock),
      clock,
      maxCallsPerAgentPerDay: 1,
    });
    await budget.consume('agent-a');
    await expect(budget.consume('agent-b')).resolves.toBeUndefined();
  });

  it('nowy dzień w Europe/Warsaw resetuje licznik', async () => {
    const clock = makeClock('2026-11-30T10:00:00Z');
    const budget = new LlmBudget({
      store: new InMemoryCounterStore(clock),
      clock,
      maxCallsPerAgentPerDay: 1,
    });
    await budget.consume('agent-a');
    clock.set('2026-11-30T23:30:00Z'); // 2026-12-01 00:30 w Warszawie
    await expect(budget.consume('agent-a')).resolves.toBeUndefined();
  });

  it('klucz licznika używa daty warszawskiej (granica doby UTC nie jest granicą doby lokalnej)', async () => {
    const clock = makeClock('2026-11-30T23:30:00Z');
    const store = new InMemoryCounterStore(clock);
    const keys: string[] = [];
    const spy = {
      increment: async (key: string, windowMs: number) => {
        keys.push(key);
        return store.increment(key, windowMs);
      },
      add: (key: string, amount: number, windowMs: number) => store.add(key, amount, windowMs),
      peek: (key: string, windowMs: number) => store.peek(key, windowMs),
      reset: (key: string) => store.reset(key),
    };
    const budget = new LlmBudget({ store: spy, clock, maxCallsPerAgentPerDay: 10 });
    await budget.consume('agent-a');
    expect(keys).toEqual(['llm:agent-a:2026-12-01']);
  });
});
