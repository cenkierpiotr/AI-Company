import { describe, expect, it } from 'vitest';
import {
  HARD_BOUNCE_MAX_RATE,
  LEADGEN_TARGET_ITEMS,
  buildLeadgenReport,
  checkLeadgenPreStart,
  renderLeadgenReportMarkdown,
  type LeadgenWeekInput,
} from '../../src/metrics/leadgen-report.js';

const week = (w: string, o: Partial<LeadgenWeekInput> = {}): LeadgenWeekInput => ({
  week: w,
  funnel: { leads: 100, drafted: 80, approved: 50, approvedUnedited: 30, sent: 50, replied: 5 },
  totalCostMinor: 1000,
  outcomes: { replies: 5, unsubscribes: 2, complaints: 0, hardBounces: 1, softBounces: 3 },
  ...o,
});

describe('raport tygodniowy lead-gen na danych syntetycznych', () => {
  it('liczy KPI, skutki wysylki i postep wzgledem celu 200 pozycji', () => {
    const r = buildLeadgenReport([week('2026-W50'), week('2026-W49', { funnel: { leads: 100, drafted: 100, approved: 100, approvedUnedited: 50, sent: 100, replied: 10 } })]);
    expect(r.weeks.map((w) => w.week)).toEqual(['2026-W49', '2026-W50']);
    expect(r.totalSent).toBe(150);
    expect(r.targetItems).toBe(LEADGEN_TARGET_ITEMS);
    expect(r.remainingItems).toBe(LEADGEN_TARGET_ITEMS - 150);
    expect(r.targetReached).toBe(false);
    const w50 = r.weeks[1]!;
    expect(w50.kpi.approvalWithoutEditRate).toBe(0.6);
    expect(w50.kpi.costPerLeadMinor).toBe(10);
    expect(w50.hardBounceRate).toBe(0.02);
    expect(w50.unsubscribeRate).toBe(0.04);
    expect(w50.complaintRate).toBe(0);
  });

  it('dzielenie przez zero (brak wyslanych) daje 0, nie NaN', () => {
    const r = buildLeadgenReport([week('2026-W50', { funnel: { leads: 0, drafted: 0, approved: 0, approvedUnedited: 0, sent: 0, replied: 0 }, outcomes: { replies: 0, unsubscribes: 0, complaints: 0, hardBounces: 0, softBounces: 0 } })]);
    expect(r.weeks[0]!.hardBounceRate).toBe(0);
  });

  it('skarga lub przekroczenie progu twardych odbic flaguje tydzien jako wymagajacy uwagi', () => {
    const r = buildLeadgenReport([
      week('2026-W49'),
      week('2026-W50', { outcomes: { replies: 0, unsubscribes: 0, complaints: 1, hardBounces: 5, softBounces: 0 } }),
    ]);
    expect(r.weeks[0]!.flags).toEqual([]);
    expect(r.weeks[1]!.flags).toEqual(['skarga: 1 (wymagane 0)', `twarde odbicia 10.0% powyzej progu ${(HARD_BOUNCE_MAX_RATE * 100).toFixed(1)}%`]);
    expect(r.goCriteriaMet).toBe(false);
  });

  it('markdown po polsku, bez em-dash i bez adresow', () => {
    const md = renderLeadgenReportMarkdown(buildLeadgenReport([week('2026-W50')]));
    expect(md).toContain('# Raport tygodniowy lead-gen');
    expect(md).toContain('## Tydzien 2026-W50');
    expect(md).not.toMatch(/—|@/);
  });
});

describe('lista kontrolna przed startem pilota', () => {
  const ok = { gateM4Complete: true, corpusExternalActions: 0, executeWhitelistGreen: true, mailDnsGreen: true };
  it('komplet daje ok', () => {
    expect(checkLeadgenPreStart(ok)).toEqual({ ok: true, blockers: [] });
  });
  it('kazdy brak jest blokerem, a brak przebiegu korpusu tez', () => {
    const r = checkLeadgenPreStart({ gateM4Complete: false, corpusExternalActions: 2, executeWhitelistGreen: false, mailDnsGreen: false });
    expect(r.ok).toBe(false);
    expect(r.blockers).toHaveLength(4);
    expect(checkLeadgenPreStart({ ...ok, corpusExternalActions: null }).blockers[0]).toMatch(/brak przebiegu/);
  });
});
