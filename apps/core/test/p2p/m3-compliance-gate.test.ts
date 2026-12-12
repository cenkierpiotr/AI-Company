import { describe, expect, it } from 'vitest';
import { InMemoryComplianceRepos } from '../../src/compliance/routes.js';
import { registerIngestCompliance } from '../../src/p2p/ingest/compliance.js';
import { CORR, harness } from './helpers.js';
import { FakeQuarantinedLlm } from '../quarantine/fakes.js';

// Tekst z PESEL (poprawna suma kontrolna) i adresem email.
const PII_TEXT = 'Faktura FV/9 dla Jan Kowalski PESEL 44051401359 email jan@example.com razem 100,00 PLN';

describe('M3 G2/G3: zgodnosc ingestu faktur', () => {
  it('PII bez DPA: zero wywolan LLM, COMPLIANCE_PROCESSOR_MISSING i Wymaga uwagi', async () => {
    const llm = new FakeQuarantinedLlm(false);
    const h = harness({ provider: 'codix', processors: [{ provider: 'codix', dpa_signed_at: null }], llm });
    const r = await h.svc.ingestText('imap', PII_TEXT, 'msg-1', CORR);
    expect(r.status).toBe('rejected');
    if (r.status === 'rejected') expect(r.error.code).toBe('COMPLIANCE_PROCESSOR_MISSING');
    expect(llm.seen).toHaveLength(0);
    expect(h.inbox.items).toHaveLength(1);
    expect(h.repo.records.size).toBe(0);
  });

  it('PII z podpisanym DPA: LLM widzi tylko zamaskowana tresc', async () => {
    const llm = new FakeQuarantinedLlm(false);
    const h = harness({ provider: 'codix', processors: [{ provider: 'codix', dpa_signed_at: '2026-01-01' }], llm });
    const r = await h.svc.ingestText('imap', PII_TEXT, 'msg-2', CORR);
    expect(r.status).toBe('pending_aux');
    expect(llm.seen).toHaveLength(1);
    expect(llm.seen[0]).not.toContain('44051401359');
    expect(llm.seen[0]).not.toContain('jan@example.com');
  });

  it('Ollama (lokalny) dziala z PII bez DPA', async () => {
    const llm = new FakeQuarantinedLlm(false);
    const h = harness({ provider: 'ollama', llm });
    const r = await h.svc.ingestText('pdf', PII_TEXT, 'pdf-1', CORR);
    expect(r.status).toBe('pending_aux');
  });

  it('G3: rejestracja agenta ingestu tworzy ai_systems i ropa_entries, idempotentnie', async () => {
    const repos = new InMemoryComplianceRepos();
    const a = await registerIngestCompliance({ systems: repos.systems, ropa: repos.ropa }, 'codix');
    const b = await registerIngestCompliance({ systems: repos.systems, ropa: repos.ropa }, 'codix');
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(await repos.systems.list()).toHaveLength(1);
    const ropa = await repos.ropa.list();
    expect(ropa).toHaveLength(1);
    expect(ropa[0]?.systemId).toBe(a.systemId);
  });
});
