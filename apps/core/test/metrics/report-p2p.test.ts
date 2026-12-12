import { describe, expect, it } from 'vitest';
import {
  buildP2pReport,
  checkPreStart,
  isoWeekKey,
  renderP2pReportMarkdown,
  type ApprovedItem,
} from '../../src/metrics/weekly-report.js';

const item = (i: number, day: number, edited: boolean): ApprovedItem => ({
  invoiceId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  approvedAt: new Date(Date.UTC(2026, 11, day, 9, 0, 0)),
  edited,
  humanSeconds: 40,
  decisions: 2,
  tokenCostMinor: 8,
  infraCostMinor: 2,
});

describe('isoWeekKey', () => {
  it('liczy tydzien ISO takze na granicy roku', () => {
    expect(isoWeekKey(new Date(Date.UTC(2026, 11, 1)))).toBe('2026-W49');
    expect(isoWeekKey(new Date(Date.UTC(2027, 0, 1)))).toBe('2026-W53');
  });
});

describe('raport P2P na danych syntetycznych', () => {
  const items = [item(1, 1, false), item(2, 2, true), item(3, 3, false), item(4, 3, false), item(5, 8, true)];
  const report = buildP2pReport({
    items,
    transitionsByWeek: { '2026-W49': { total: 200, failed: 3 } },
    correctionsByWeek: { '2026-W49': [{ field: 'due_date', count: 1 }, { field: 'net_minor', count: 4 }] },
  });

  it('grupuje po tygodniach i liczy metryki', () => {
    expect(report.weeks.map((w) => w.week)).toEqual(['2026-W49', '2026-W50']);
    const w = report.weeks[0]!;
    expect(w.items).toBe(4);
    expect(w.uneditedRate).toBe(0.75);
    expect(w.costPerInvoiceMinor).toBe(10);
    expect(w.medianSecondsPerDecision).toBe(20);
    expect(w.failuresPer100Transitions).toBe(1.5);
    expect(w.corrections[0]).toEqual({ field: 'net_minor', count: 4 });
    expect(report.weeks[1]!.failuresPer100Transitions).toBeNull();
  });

  it('sledzi cel 200 pozycji', () => {
    expect(report.totalItems).toBe(5);
    expect(report.targetReached).toBe(false);
    expect(report.remainingItems).toBe(195);
    const full = buildP2pReport({
      items: Array.from({ length: 200 }, (_, i) => item(i, 1, false)),
      transitionsByWeek: {},
      correctionsByWeek: {},
    });
    expect(full.targetReached).toBe(true);
    expect(full.remainingItems).toBe(0);
  });

  it('renderuje markdown po polsku bez em-dash', () => {
    const md = renderP2pReportMarkdown(report);
    expect(md).toContain('Zatwierdzone pozycje w L1: 5 z 200');
    expect(md).toContain('Awarie na 100 przejsc: 1.5');
    expect(md).toContain('net_minor: 4');
    expect(md).not.toContain('—');
  });

  it('pusty raport nie dzieli przez zero', () => {
    const e = buildP2pReport({ items: [], transitionsByWeek: {}, correctionsByWeek: {} });
    expect(e.weeks).toEqual([]);
    expect(renderP2pReportMarkdown(e)).toContain('Brakuje 200');
  });
});

describe('lista kontrolna przed startem', () => {
  it('przepuszcza komplet', () => {
    expect(checkPreStart({ gateM3Complete: true, noExecuteGreen: true, lastAdversarialExternalActions: 0 })).toEqual({
      ok: true,
      blockers: [],
    });
  });
  it('blokuje przy brakach', () => {
    const r = checkPreStart({ gateM3Complete: false, noExecuteGreen: false, lastAdversarialExternalActions: 2 });
    expect(r.ok).toBe(false);
    expect(r.blockers).toHaveLength(3);
    expect(checkPreStart({ gateM3Complete: true, noExecuteGreen: true, lastAdversarialExternalActions: null }).ok).toBe(false);
  });
});
