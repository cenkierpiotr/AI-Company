import { describe, expect, it } from 'vitest';
import {
  InMemoryProcessorRepo,
  resolveProcessorEntries,
} from '../../src/compliance/processors.js';

// M1-T13: dostawca LLM bez dpa_signed_at blokuje prompty z PII (powiązanie z M1-T01,
// processor-gate.ts czyta ProcessorEntry). Repozytorium processors zastępuje
// poprzednie źródło instance_settings.llm_processors, kształt wpisu bez zmian.
describe('resolveProcessorEntries (repozytorium processors -> bramka T01)', () => {
  it('wpis z dpa_signed_at przechodzi przez bramkę T01 dla PII', () => {
    const repo = new InMemoryProcessorRepo();
    repo.seed({ id: '11111111-1111-4111-8111-111111111111', name: 'Gemini', dpaSignedAt: '2026-12-01', country: 'PL', scope: 'llm' });
    const entries = resolveProcessorEntries(repo.rows());
    expect(entries).toEqual([{ provider: 'gemini', dpa_signed_at: '2026-12-01', scope: 'llm' }]);
    // kształt zgodny z isProviderAllowed z T01: wpis z datą DPA autoryzuje
    expect(entries.some((e) => e.provider === 'gemini' && e.dpa_signed_at !== null)).toBe(true);
  });

  it('wpis bez dpa_signed_at daje pustą datę: bramka T01 blokuje PII', () => {
    const repo = new InMemoryProcessorRepo();
    repo.seed({ id: '22222222-2222-4222-8222-222222222222', name: 'Codix', dpaSignedAt: null, country: 'FR', scope: 'llm' });
    const entries = resolveProcessorEntries(repo.rows());
    expect(entries).toEqual([{ provider: 'codix', dpa_signed_at: null, scope: 'llm' }]);
    expect(entries.some((e) => e.provider === 'codix' && e.dpa_signed_at !== null)).toBe(false);
  });

  it('repozytorium śledzi podpisanie DPA przy tworzeniu i edycji', async () => {
    const repo = new InMemoryProcessorRepo();
    const created = await repo.create({ name: 'Ollama local', dpaSignedAt: null, country: 'PL', scope: 'llm' });
    expect(created.dpaSignedAt).toBeNull();
    const signed = await repo.markDpaSigned(created.id, '2026-12-10');
    expect(signed?.dpaSignedAt).toBe('2026-12-10');
    // po podpisaniu DPA bramka T01 przepuszcza PII do tego dostawcy
    const entries = resolveProcessorEntries(repo.rows());
    expect(entries.find((e) => e.dpa_signed_at !== null)?.dpa_signed_at).toBe('2026-12-10');
  });

  it('nie da się dodać dostawcy bez podanej nazwy i kraju', async () => {
    const repo = new InMemoryProcessorRepo();
    await expect(repo.create({ name: '', dpaSignedAt: null, country: 'PL', scope: 'llm' })).rejects.toThrow(/nazw/i);
    await expect(repo.create({ name: 'X', dpaSignedAt: null, country: '', scope: 'llm' })).rejects.toThrow(/kraj/i);
  });
});
