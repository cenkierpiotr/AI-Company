// M3-T12: koszt na fakture i czas czlowieka na decyzje. Metoda: docs/reports/economics-method.md.
import { median, type Queryable } from './baseline.js';

export interface LlmCostRow {
  tokensIn: number;
  tokensOut: number;
  costMinor: number;
  status: 'ok' | 'fallback' | 'error' | 'blocked_gate' | 'budget_exceeded';
}

/** Zdarzenie evt.approval.decided: decided_at minus shown_at (pokazanie pozycji). */
export interface ApprovalDecision {
  shownAt: Date | null;
  decidedAt: Date;
  edited: boolean;
}

export interface InvoiceMetrics {
  invoiceId: string;
  tokensIn: number;
  tokensOut: number;
  tokenCostMinor: number;
  infraCostMinor: number;
  humanSeconds: number;
  decisions: number;
  edited: boolean;
}

// Rozliczane sa wywolania, ktore realnie zuzyly tokeny u dostawcy (ok i fallback).
const BILLABLE: ReadonlySet<LlmCostRow['status']> = new Set(['ok', 'fallback']);

export function computeInvoiceMetrics(input: {
  invoiceId: string;
  llmCalls: LlmCostRow[];
  approvals: ApprovalDecision[];
  infraCostMinor: number;
}): InvoiceMetrics {
  let tokensIn = 0;
  let tokensOut = 0;
  let cost = 0;
  for (const c of input.llmCalls) {
    if (!BILLABLE.has(c.status)) continue;
    tokensIn += c.tokensIn;
    tokensOut += c.tokensOut;
    cost += c.costMinor;
  }
  let seconds = 0;
  for (const a of input.approvals) {
    if (!a.shownAt) continue; // bez shown_at nie da sie zmierzyc czasu; decyzja nadal sie liczy
    seconds += Math.max(0, Math.round((a.decidedAt.getTime() - a.shownAt.getTime()) / 1000));
  }
  return {
    invoiceId: input.invoiceId,
    tokensIn,
    tokensOut,
    tokenCostMinor: cost,
    infraCostMinor: input.infraCostMinor,
    humanSeconds: seconds,
    decisions: input.approvals.length,
    edited: input.approvals.some((a) => a.edited),
  };
}

export interface EconomicsReport {
  invoices: number;
  costPerInvoiceMinor: number | null;
  medianSecondsPerDecision: number | null;
  medianHumanSecondsPerInvoice: number | null;
  uneditedRate: number | null;
  /** 1 - (mediana czasu z systemem / mediana bazowa); null bez bazy. */
  timeSavedVsBaseline: number | null;
}

export function aggregateReport(
  rows: InvoiceMetrics[],
  opts: { baselineMedianSeconds: number | null },
): EconomicsReport {
  const n = rows.length;
  const perInvoice = median(rows.map((r) => r.humanSeconds));
  const perDecision = median(rows.filter((r) => r.decisions > 0).map((r) => r.humanSeconds / r.decisions));
  const base = opts.baselineMedianSeconds;
  return {
    invoices: n,
    costPerInvoiceMinor: n === 0 ? null : rows.reduce((a, r) => a + r.tokenCostMinor + r.infraCostMinor, 0) / n,
    medianSecondsPerDecision: perDecision,
    medianHumanSecondsPerInvoice: perInvoice,
    uneditedRate: n === 0 ? null : rows.filter((r) => !r.edited).length / n,
    timeSavedVsBaseline: base && base > 0 && perInvoice !== null ? 1 - perInvoice / base : null,
  };
}

export interface ProcessMetricsStore {
  upsert(m: InvoiceMetrics): Promise<void>;
  list(): Promise<InvoiceMetrics[]>;
}

export class InMemoryProcessMetricsStore implements ProcessMetricsStore {
  private readonly rows = new Map<string, InvoiceMetrics>();
  async upsert(m: InvoiceMetrics): Promise<void> {
    this.rows.set(m.invoiceId, m);
  }
  async list(): Promise<InvoiceMetrics[]> {
    return [...this.rows.values()];
  }
}

export class PgProcessMetricsStore implements ProcessMetricsStore {
  constructor(private readonly db: Queryable) {}
  async upsert(m: InvoiceMetrics): Promise<void> {
    await this.db.query(
      `INSERT INTO process_metrics (invoice_id, tokens_in, tokens_out, token_cost_minor, infra_cost_minor, human_seconds, decisions, edited)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (invoice_id) DO UPDATE SET tokens_in = EXCLUDED.tokens_in, tokens_out = EXCLUDED.tokens_out,
         token_cost_minor = EXCLUDED.token_cost_minor, infra_cost_minor = EXCLUDED.infra_cost_minor,
         human_seconds = EXCLUDED.human_seconds, decisions = EXCLUDED.decisions, edited = EXCLUDED.edited`,
      [m.invoiceId, m.tokensIn, m.tokensOut, m.tokenCostMinor, m.infraCostMinor, m.humanSeconds, m.decisions, m.edited],
    );
  }
  async list(): Promise<InvoiceMetrics[]> {
    const r = await this.db.query(
      'SELECT invoice_id, tokens_in, tokens_out, token_cost_minor, infra_cost_minor, human_seconds, decisions, edited FROM process_metrics',
    );
    return r.rows.map((x) => ({
      invoiceId: x['invoice_id'] as string,
      tokensIn: Number(x['tokens_in']),
      tokensOut: Number(x['tokens_out']),
      tokenCostMinor: Number(x['token_cost_minor']),
      infraCostMinor: Number(x['infra_cost_minor']),
      humanSeconds: Number(x['human_seconds']),
      decisions: Number(x['decisions']),
      edited: x['edited'] as boolean,
    }));
  }
}
