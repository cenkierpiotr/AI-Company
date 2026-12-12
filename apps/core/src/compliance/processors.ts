import type { ProcessorEntry } from '../llm/processor-gate.js';
import type { LlmProviderName } from '../llm/types.js';
import type { ProcessorRepo } from './repos.js';

// M1-T13: dostawcy LLM z tabeli processors zasilaja bramke DPA z M1-T01.
// Ksztalt ProcessorEntry pozostaje identyczny (provider, dpa_signed_at, scope),
// wiec isProviderAllowed/checkProcessorGate z llm/processor-gate.ts dzialaja bez zmian.

// Mapa nazw dostawcow z rejestru processors na nazwy bramki LLM (T01).
const PROVIDER_BY_SCOPE: Record<string, LlmProviderName | undefined> = {
  llm_codix: 'codix',
  llm_gemini: 'gemini',
  llm_ollama: 'ollama',
  llm_anthropic: 'anthropic',
};

export interface RegisterProcessor {
  id: string;
  name: string;
  dpaSignedAt: string | null;
  scope: string;
}

export interface ProcessorSourceRepo {
  rows(): RegisterProcessor[];
  create(input: { name: string; dpaSignedAt: string | null; country: string; scope: 'llm' | 'hosting' | 'other' }): Promise<{ id: string; dpaSignedAt: string | null }>;
  markDpaSigned(id: string, dpaSignedAt: string): Promise<{ dpaSignedAt: string | null } | null>;
}

// Testowa implementacja w pamieci.
export class InMemoryProcessorRepo implements ProcessorSourceRepo {
  private readonly items: RegisterProcessor[] = [];
  private seq = 0;

  seed(p: { id: string; name: string; dpaSignedAt: string | null; country: string; scope: string }): void {
    this.items.push({ id: p.id, name: p.name, dpaSignedAt: p.dpaSignedAt, scope: p.scope });
  }

  rows(): RegisterProcessor[] {
    return [...this.items];
  }

  async create(input: { name: string; dpaSignedAt: string | null; country: string; scope: 'llm' | 'hosting' | 'other' }): Promise<{ id: string; dpaSignedAt: string | null }> {
    if (input.name.trim() === '') throw new Error('Nazwa dostawcy jest wymagana.');
    if (input.country.trim() === '') throw new Error('Kraj dostawcy jest wymagany.');
    const id = `30000000-0000-4000-8000-${String(++this.seq).padStart(12, '0')}`;
    this.items.push({ id, name: input.name, dpaSignedAt: input.dpaSignedAt, scope: input.scope });
    return { id, dpaSignedAt: input.dpaSignedAt };
  }

  async markDpaSigned(id: string, dpaSignedAt: string): Promise<{ dpaSignedAt: string | null } | null> {
    const item = this.items.find((i) => i.id === id);
    if (!item) return null;
    item.dpaSignedAt = dpaSignedAt;
    return { dpaSignedAt };
  }
}

// Zamienia wiersze rejestru processors na wpisy zrodlowe bramki T01.
// Dostawcy modelu jezykowego (scope llm) mapowani sa po nazwie na providerow bramki;
// wiersz z pusta dpa_signed_at przechodzi dalej (bramka zablokuje PII dla niego).
export function resolveProcessorEntries(rows: readonly RegisterProcessor[]): ProcessorEntry[] {
  const out: ProcessorEntry[] = [];
  for (const r of rows) {
    const provider = resolveProvider(r.name, r.scope);
    if (provider) out.push({ provider, dpa_signed_at: r.dpaSignedAt, scope: r.scope });
  }
  return out;
}

// Nazwa z rejestru na provider bramki: dopasowanie po znanej nazwie, poza nia scope hosting/other
// nie zasilaja bramki LLM (to nie dostawcy modelu).
function resolveProvider(name: string, _scope: string): LlmProviderName | undefined {
  void _scope;
  const n = name.toLowerCase();
  if (n.includes('codix')) return 'codix';
  if (n.includes('gemini') || n.includes('google')) return 'gemini';
  if (n.includes('ollama')) return 'ollama';
  if (n.includes('anthropic')) return 'anthropic';
  return PROVIDER_BY_SCOPE[`llm_${n}`];
}

// Zrodlo dla LlmGatewayImpl.opts.processors: odczyt tabeli processors i mapowanie
// na ProcessorEntry (kompatybilne z isProviderAllowed z T01).
export function processorsFromRepo(repo: ProcessorRepo): () => Promise<ProcessorEntry[]> {
  return async () => resolveProcessorEntries((await repo.list()).map(toRegisterProcessor));
}

const toRegisterProcessor = (p: {
  id: string;
  name: string;
  dpaSignedAt: string | null;
  scope: 'llm' | 'hosting' | 'other';
}): RegisterProcessor => ({ id: p.id, name: p.name, dpaSignedAt: p.dpaSignedAt, scope: p.scope });
