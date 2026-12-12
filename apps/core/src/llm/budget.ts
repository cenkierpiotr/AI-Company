import { createError, type AuditSink } from '@acos/contracts';
import { LlmError } from './types.js';
import type { Clock, CounterStore } from '../safety/counter-store.js';

const DAY_MS = 25 * 60 * 60 * 1000; // zapas ponad dobę: klucz dzienny i tak wygasa po dacie
const MONTH_MS = 32 * 24 * 60 * 60 * 1000; // zapas ponad miesiąc: klucz miesięczny i tak wygasa po nazwie miesiąca

/** Globalne limity instancji (wszyscy agenci razem). Koszt w groszach (PLN minor). */
export interface LlmBudgetLimits {
  dailyTokens: number;
  monthlyTokens: number;
  dailyCostMinor: number;
  monthlyCostMinor: number;
}

/** Konserwatywne domyślne limity, gdy brak env (patrz docs/runbooks/capacity.md). */
export const DEFAULT_LLM_BUDGET_LIMITS: LlmBudgetLimits = {
  dailyTokens: 2_000_000,
  monthlyTokens: 40_000_000,
  dailyCostMinor: 5_000, // 50 PLN
  monthlyCostMinor: 100_000, // 1000 PLN
};

function positive(v: string | undefined, fallback: number, scale = 1): number {
  if (v === undefined || v.trim() === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * scale) : fallback;
}

/** Limity z env: LLM_BUDGET_DAILY_TOKENS, LLM_BUDGET_MONTHLY_TOKENS, LLM_BUDGET_DAILY_PLN, LLM_BUDGET_MONTHLY_PLN. */
export function llmBudgetLimitsFromEnv(env: Record<string, string | undefined>): LlmBudgetLimits {
  const d = DEFAULT_LLM_BUDGET_LIMITS;
  return {
    dailyTokens: positive(env['LLM_BUDGET_DAILY_TOKENS'], d.dailyTokens),
    monthlyTokens: positive(env['LLM_BUDGET_MONTHLY_TOKENS'], d.monthlyTokens),
    dailyCostMinor: positive(env['LLM_BUDGET_DAILY_PLN'], d.dailyCostMinor, 100),
    monthlyCostMinor: positive(env['LLM_BUDGET_MONTHLY_PLN'], d.monthlyCostMinor, 100),
  };
}

export interface LlmBudgetUsage {
  daily: { tokens: number; costMinor: number };
  monthly: { tokens: number; costMinor: number };
}

/** Miesiąc YYYY-MM w strefie Europe/Warsaw. */
export const warsawMonth = (d: Date): string => warsawDay(d).slice(0, 7);

/** Data YYYY-MM-DD w strefie Europe/Warsaw (nie w UTC). */
export function warsawDay(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Warsaw',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export class LlmBudget {
  constructor(
    private readonly opts: {
      store: CounterStore;
      clock: Clock;
      maxCallsPerAgentPerDay: number;
      /** Globalne limity tokenów i kosztu; brak = tylko limit wywołań per agent. */
      limits?: LlmBudgetLimits;
      /** Wpis audytu przy przekroczeniu limitu. */
      audit?: AuditSink;
    },
  ) {}

  private async deny(agentId: string, rule: string, message: string): Promise<never> {
    const error = createError({ code: 'BUDGET_EXCEEDED', message, correlation_id: agentId });
    await this.opts.audit?.append({
      actor: { kind: 'system', id: 'llm-budget' },
      action: 'llm.budget.exceeded',
      meta: { agent_id: agentId, rule, result: 'denied' },
    });
    throw new LlmError(error);
  }

  /** Liczy wywołanie agenta w bieżącym dniu; rzuca BUDGET_EXCEEDED po przekroczeniu limitu. */
  async consume(agentId: string): Promise<void> {
    const key = `llm:${agentId}:${warsawDay(this.opts.clock.now())}`;
    const count = await this.opts.store.increment(key, DAY_MS);
    if (count > this.opts.maxCallsPerAgentPerDay) {
      await this.deny(
        agentId,
        'calls_per_agent_day',
        `Agent ${agentId} wyczerpał dzienny limit wywołań LLM (${this.opts.maxCallsPerAgentPerDay}).`,
      );
    }
  }

  private keys() {
    const now = this.opts.clock.now();
    const day = warsawDay(now);
    return {
      dayTokens: `llmtok:d:${day}`,
      dayCost: `llmcost:d:${day}`,
      monthTokens: `llmtok:m:${warsawMonth(now)}`,
      monthCost: `llmcost:m:${warsawMonth(now)}`,
    };
  }

  /** Sprawdza globalne limity tokenów i kosztu przed wywołaniem dostawcy. */
  async assertWithinLimits(agentId: string): Promise<void> {
    const lim = this.opts.limits;
    if (!lim) return;
    const u = await this.usage();
    const checks: Array<[string, number, number, string]> = [
      ['tokens_day', u.daily.tokens, lim.dailyTokens, 'dzienny limit tokenów LLM'],
      ['tokens_month', u.monthly.tokens, lim.monthlyTokens, 'miesięczny limit tokenów LLM'],
      ['cost_day', u.daily.costMinor, lim.dailyCostMinor, 'dzienny limit kosztu LLM'],
      ['cost_month', u.monthly.costMinor, lim.monthlyCostMinor, 'miesięczny limit kosztu LLM'],
    ];
    for (const [rule, used, max, label] of checks) {
      if (used >= max) await this.deny(agentId, rule, `Wyczerpano ${label} (${used}/${max}).`);
    }
  }

  /** Zapisuje faktyczne zużycie po udanym wywołaniu. */
  async recordUsage(tokens: number, costMinor: number): Promise<void> {
    const k = this.keys();
    const t = Math.max(0, Math.round(tokens));
    const c = Math.max(0, Math.round(costMinor));
    if (t > 0) {
      await this.opts.store.add(k.dayTokens, t, DAY_MS);
      await this.opts.store.add(k.monthTokens, t, MONTH_MS);
    }
    if (c > 0) {
      await this.opts.store.add(k.dayCost, c, DAY_MS);
      await this.opts.store.add(k.monthCost, c, MONTH_MS);
    }
  }

  async usage(): Promise<LlmBudgetUsage> {
    const k = this.keys();
    const s = this.opts.store;
    const [dt, dc, mt, mc] = await Promise.all([
      s.peek(k.dayTokens, DAY_MS),
      s.peek(k.dayCost, DAY_MS),
      s.peek(k.monthTokens, MONTH_MS),
      s.peek(k.monthCost, MONTH_MS),
    ]);
    return { daily: { tokens: dt, costMinor: dc }, monthly: { tokens: mt, costMinor: mc } };
  }

  get limits(): LlmBudgetLimits | undefined {
    return this.opts.limits;
  }

  get maxCallsPerAgentPerDay(): number {
    return this.opts.maxCallsPerAgentPerDay;
  }
}
