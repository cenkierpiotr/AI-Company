import { describe, expect, it } from 'vitest';
import { buildMorningReport, isReportWindow, LLM_DRAFT_LABEL } from '../../src/metrics/morning-report.js';
import { computeKpi } from '../../src/metrics/kpi.js';

const funnel = { leads: 10, drafted: 8, approved: 4, approvedUnedited: 3, sent: 4, replied: 1 };
const mk = (iso: string, extra = {}) => ({ now: new Date(iso), funnel, kpi: computeKpi(funnel, 100), attentionRefs: ['lead-1'], ...extra });

describe('raport poranny', () => {
  it('nie powstaje przed 06:55 ani w nocy (Europe/Warsaw)', () => {
    expect(isReportWindow(new Date('2026-12-02T05:50:00Z'))).toBe(false); // 06:50
    expect(isReportWindow(new Date('2026-12-02T05:55:00Z'))).toBe(true); // 06:55
    expect(isReportWindow(new Date('2026-12-02T18:30:00Z'))).toBe(false); // 19:30
    expect(buildMorningReport(mk('2026-12-02T05:00:00Z'))).toBeNull();
  });
  it('bez PII: tylko referencje, adresy w podsumowaniu LLM ukryte, szkic oznaczony', () => {
    const r = buildMorningReport(mk('2026-12-02T06:15:00Z', { llmSummary: 'Pisz do jan@firma.pl' }))!;
    expect(r).toContain('lead-1');
    expect(r).toContain(LLM_DRAFT_LABEL);
    expect(r).not.toMatch(/@/);
  });
});
