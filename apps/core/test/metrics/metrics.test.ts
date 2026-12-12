import { describe, expect, it } from 'vitest';
import {
  aggregateReport,
  computeInvoiceMetrics,
  InMemoryProcessMetricsStore,
  type ApprovalDecision,
  type LlmCostRow,
} from '../../src/metrics/process-metrics.js';

const INV = '11111111-1111-4111-8111-111111111111';
const t = (s: number): Date => new Date(Date.UTC(2026, 11, 1, 8, 0, 0) + s * 1000);
const llm = (tin: number, tout: number, cost: number, status: LlmCostRow['status'] = 'ok'): LlmCostRow => ({
  tokensIn: tin,
  tokensOut: tout,
  costMinor: cost,
  status,
});
const dec = (shown: number | null, decided: number, edited = false): ApprovalDecision => ({
  shownAt: shown === null ? null : t(shown),
  decidedAt: t(decided),
  edited,
});

describe('metryki per faktura', () => {
  it('sumuje koszt tokenow z llm_calls (ok i fallback), pomija bledy bez kosztu', () => {
    const m = computeInvoiceMetrics({
      invoiceId: INV,
      llmCalls: [llm(100, 50, 7), llm(10, 5, 3, 'fallback'), llm(0, 0, 0, 'blocked_gate')],
      approvals: [],
      infraCostMinor: 4,
    });
    expect(m).toMatchObject({ tokensIn: 110, tokensOut: 55, tokenCostMinor: 10, infraCostMinor: 4 });
  });

  it('czas czlowieka = suma (decided_at - shown_at), decyzje liczone, brak shown_at pomijany w czasie', () => {
    const m = computeInvoiceMetrics({
      invoiceId: INV,
      llmCalls: [],
      approvals: [dec(0, 20), dec(30, 45), dec(null, 60)],
      infraCostMinor: 0,
    });
    expect(m.humanSeconds).toBe(35);
    expect(m.decisions).toBe(3);
    expect(m.edited).toBe(false);
  });

  it('ujemny odstep (zegar) jest obcinany do 0, edited gdy jakakolwiek edycja', () => {
    const m = computeInvoiceMetrics({
      invoiceId: INV,
      llmCalls: [],
      approvals: [dec(50, 10), dec(0, 5, true)],
      infraCostMinor: 0,
    });
    expect(m.humanSeconds).toBe(5);
    expect(m.edited).toBe(true);
  });
});

describe('raport ekonomii', () => {
  const mk = (cost: number, secs: number, decisions: number, edited: boolean) => ({
    invoiceId: INV,
    tokensIn: 0,
    tokensOut: 0,
    tokenCostMinor: cost,
    infraCostMinor: 0,
    humanSeconds: secs,
    decisions,
    edited,
  });

  it('koszt na fakture, mediana czasu na decyzje, odsetek zatwierdzen bez edycji', () => {
    const r = aggregateReport([mk(10, 20, 2, false), mk(30, 30, 1, true), mk(20, 90, 3, false)], {
      baselineMedianSeconds: 120,
    });
    expect(r.invoices).toBe(3);
    expect(r.costPerInvoiceMinor).toBe(20);
    expect(r.medianSecondsPerDecision).toBe(30);
    expect(r.uneditedRate).toBeCloseTo(2 / 3);
    expect(r.medianHumanSecondsPerInvoice).toBe(30);
    expect(r.timeSavedVsBaseline).toBeCloseTo(0.75);
  });

  it('pusty zbior daje null-e, nie NaN', () => {
    const r = aggregateReport([], { baselineMedianSeconds: null });
    expect(r).toMatchObject({ invoices: 0, costPerInvoiceMinor: null, medianSecondsPerDecision: null, uneditedRate: null });
    expect(r.timeSavedVsBaseline).toBeNull();
  });

  it('magazyn jest idempotentny po invoice_id (upsert)', async () => {
    const s = new InMemoryProcessMetricsStore();
    await s.upsert(mk(1, 1, 1, false));
    await s.upsert(mk(5, 2, 1, true));
    const all = await s.list();
    expect(all).toHaveLength(1);
    expect(all[0]?.tokenCostMinor).toBe(5);
  });
});
