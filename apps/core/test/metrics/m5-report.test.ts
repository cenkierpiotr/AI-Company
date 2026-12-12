import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildM5Report, renderM5ReportMarkdown, type M5Input } from '../../src/metrics/m5-report.js';

const base = (o: Partial<M5Input> = {}): M5Input => ({
  periodDays: 14,
  documents: { total: 40, letters: 12, approved: 30, approvedWithoutEdit: 24, requiringQesPerMonth: 3 },
  kb: { byState: { draft: 5, in_review: 2, published: 20 }, byTrust: { trusted: 22, untrusted: 5 }, reuseCount: 41, improveCount: 9, agentEntriesRejected: 4 },
  unapprovedPublications: 0,
  restoreTest: { passed: true, blobsChecked: 52 },
  adr0014OpenItems: 0,
  userApproved: true,
  ...o,
});

describe('raport M5 na danych syntetycznych', () => {
  it('GO gdy wszystkie kryteria spelnione', () => {
    const r = buildM5Report(base());
    expect(r.verdict).toBe('GO');
    expect(r.metrics.approvedWithoutEditRate).toBe(0.8);
    expect(r.qesReassess).toBe(false);
  });
  it('NO_GO przy publikacji bez zatwierdzenia', () => {
    const r = buildM5Report(base({ unapprovedPublications: 1 }));
    expect(r.verdict).toBe('NO_GO');
    expect(r.criteria.find((k) => k.id === 'K2')!.status).toBe('fail');
  });
  it('NO_GO gdy okres krotszy niz 14 dni, test odtwarzania czerwony lub zero blobow', () => {
    expect(buildM5Report(base({ periodDays: 13 })).verdict).toBe('NO_GO');
    expect(buildM5Report(base({ restoreTest: { passed: false, blobsChecked: 5 } })).verdict).toBe('NO_GO');
    expect(buildM5Report(base({ restoreTest: { passed: true, blobsChecked: 0 } })).verdict).toBe('NO_GO');
  });
  it('PENDING bez testu odtwarzania lub bez zatwierdzenia uzytkownika', () => {
    expect(buildM5Report(base({ restoreTest: null })).verdict).toBe('PENDING');
    expect(buildM5Report(base({ userApproved: false })).verdict).toBe('PENDING');
  });
  it('NO_GO przy otwartych pozycjach ADR-0014', () => {
    expect(buildM5Report(base({ adr0014OpenItems: 2 })).verdict).toBe('NO_GO');
  });
  it('flaguje przekroczenie progu QES i brak danych o zatwierdzeniach', () => {
    const r = buildM5Report(base({ documents: { total: 0, letters: 0, approved: 0, approvedWithoutEdit: 0, requiringQesPerMonth: 11 } }));
    expect(r.qesReassess).toBe(true);
    expect(r.metrics.approvedWithoutEditRate).toBeNull();
  });
  it('markdown zawiera metryki, kryteria i werdykt, bez em-dash', () => {
    const md = renderM5ReportMarkdown(buildM5Report(base()));
    expect(md).toContain('kb_reuse_count: 41');
    expect(md).toContain('| K2 |');
    expect(md).toContain('Werdykt: **GO**');
    expect(md).not.toContain('—');
  });
});

describe('zapytanie kontrolne no-unapproved-publish', () => {
  const sql = readFileSync(new URL('../../../../scripts/checks/no-unapproved-publish.sql', import.meta.url), 'utf8');
  const mig = readFileSync(new URL('../../../../packages/db/migrations/0150_m5_dogfood.sql', import.meta.url), 'utf8');
  it('wola funkcje kontrolna obejmujaca dokumenty, KB, SOP i procedury, wymagajac czlowieka', () => {
    expect(sql).toContain('m5_unapproved_publications()');
    for (const t of ['documents', 'kb_articles', 'sop_proposals', 'procedure_versions']) expect(mig).toContain(t);
    expect(mig).toContain("p.kind = 'human'");
  });
});
