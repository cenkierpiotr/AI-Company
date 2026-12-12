import type { AuditSink, Clock } from '@acos/contracts';
import { LlmBudget, llmBudgetLimitsFromEnv } from './budget.js';
import { PgLlmCallLog, type Queryable } from './call-log.js';
import { LlmGatewayImpl } from './gateway.js';
import { anthropicProvider } from './providers/anthropic.js';
import { codixProvider } from './providers/codix.js';
import { geminiProvider } from './providers/gemini.js';
import { priceBookFromEnv, type PriceBook } from './pricing.js';
import { ollamaProvider } from './providers/ollama.js';
import { outboundFetchFromEnv } from '../safety/outbound-guard.js';
import type { LlmProvider } from './types.js';
import type { CounterStore } from '../safety/counter-store.js';
import type { ProcessorEntry } from './processor-gate.js';

type Env = Record<string, string | undefined>;

/** Dostawcy z env; kolejność = priorytet fallbacku (domyślnie lokalny Ollama pierwszy; nadpisanie: LLM_PROVIDER_ORDER). Brak env = dostawca pominięty. */
export function providersFromEnv(env: Env, pricing: PriceBook = priceBookFromEnv(env)): LlmProvider[] {
  const out: LlmProvider[] = [];
  const ollama = env['LLM_OLLAMA_URL'];
  if (ollama) out.push(ollamaProvider({ baseUrl: ollama, model: env['LLM_OLLAMA_MODEL'] ?? 'qwen3.5:4b' }));
  const codixUrl = env['LLM_CODIX_URL'];
  const codixKey = env['LLM_CODIX_API_KEY'];
  if (codixUrl && codixKey) out.push(codixProvider({ baseUrl: codixUrl, apiKey: codixKey, model: env['LLM_CODIX_MODEL'] ?? 'pro', pricing, fetchImpl: outboundFetchFromEnv(env) }));
  const geminiUrl = env['LLM_GEMINI_URL'];
  const geminiKey = env['LLM_GEMINI_API_KEY'];
  if (geminiUrl && geminiKey) out.push(geminiProvider({ baseUrl: geminiUrl, apiKey: geminiKey, model: env['LLM_GEMINI_MODEL'] ?? 'gemini-2.5-flash', pricing, fetchImpl: outboundFetchFromEnv(env) }));
  const anthropicKey = env['LLM_ANTHROPIC_API_KEY'];
  const anthropicModel = env['LLM_ANTHROPIC_MODEL'];
  if (anthropicKey && anthropicModel) out.push(anthropicProvider({ baseUrl: env['LLM_ANTHROPIC_URL'] ?? 'https://api.anthropic.com', apiKey: anthropicKey, model: anthropicModel, pricing, fetchImpl: outboundFetchFromEnv(env) }));
  // LLM_PROVIDER_ORDER (np. "codix,ollama"): wymienieni pierwsi w podanej kolejnosci, reszta po nich w domyslnej.
  const order = (env['LLM_PROVIDER_ORDER'] ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (order.length === 0) return out;
  const rank = (n: string): number => {
    const i = order.indexOf(n);
    return i === -1 ? order.length : i;
  };
  return [...out].sort((a, b) => rank(a.name) - rank(b.name)); // sort jest stabilny
}

export interface LlmWiringDeps {
  env: Env;
  store: CounterStore;
  clock: Clock;
  audit: AuditSink;
  db: Queryable;
  processors: () => Promise<ProcessorEntry[]>;
}

/** Produkcyjna brama LLM z budżetem (wywołania per agent + globalne tokeny/koszt, audyt przekroczeń). */
export function createLlmFromEnv(d: LlmWiringDeps): { budget: LlmBudget; gateway: LlmGatewayImpl } {
  const budget = new LlmBudget({
    store: d.store,
    clock: d.clock,
    maxCallsPerAgentPerDay: Number(d.env['LLM_DAILY_LIMIT_PER_AGENT'] ?? 1000),
    limits: llmBudgetLimitsFromEnv(d.env),
    audit: d.audit,
  });
  const gateway = new LlmGatewayImpl({
    providers: providersFromEnv(d.env),
    budget,
    log: new PgLlmCallLog(d.db),
    processors: d.processors,
    clock: d.clock,
  });
  return { budget, gateway };
}
