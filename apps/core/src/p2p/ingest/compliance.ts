import type { AiSystemRepo, RopaRepo } from '../../compliance/repos.js';
import type { LlmProviderName } from '../../llm/types.js';

export const INGEST_SYSTEM_NAME = 'p2p-invoice-ingest';

/** G3: ingest faktur ma wpis w ai_systems i ropa_entries zanim zacznie przetwarzac dane. Idempotentne. */
export async function registerIngestCompliance(repos: { systems: AiSystemRepo; ropa: RopaRepo }, provider: LlmProviderName): Promise<{ systemId: string; created: boolean }> {
  const existing = (await repos.systems.list()).find((s) => s.name === INGEST_SYSTEM_NAME);
  if (existing) return { systemId: existing.id, created: false };
  const sys = await repos.systems.create({
    name: INGEST_SYSTEM_NAME,
    purpose: 'Ekstrakcja pól faktur z maili i PDF (odczyt pomocniczy); źródłem prawdy jest KSeF',
    riskClass: 'limited',
    provider,
  });
  await repos.ropa.create({
    systemId: sys.id,
    purpose: 'Przyjmowanie i ewidencja faktur zakupowych (P2P)',
    categories: ['dane identyfikacyjne kontrahenta (NIP, nazwa)', 'dane transakcyjne (kwoty, terminy)'],
    legalBasis: 'art. 6 ust. 1 lit. b i c RODO',
    retention: '5 lat od końca roku podatkowego',
    processors: provider === 'ollama' ? [] : [provider],
  });
  return { systemId: sys.id, created: true };
}
