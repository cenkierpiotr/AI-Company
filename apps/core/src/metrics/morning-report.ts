// M4-T06: raport poranny. Czesc deterministyczna (liczby, referencje bez PII) + podsumowanie LLM oznaczone jako szkic.
import { localParts } from '../time/zone.js';
import type { FunnelCounts, Kpi } from './kpi.js';

export const REPORT_TZ = 'Europe/Warsaw';
export const LLM_DRAFT_LABEL = '[SZKIC AI - do weryfikacji]';

/** Raport nie wychodzi w ciszy nocnej: okno 06:55-19:00 czasu warszawskiego. */
export function isReportWindow(now: Date): boolean {
  const p = localParts(now, REPORT_TZ);
  const m = p.hour * 60 + p.minute;
  return m >= 6 * 60 + 55 && m < 19 * 60;
}

export interface ReportInput {
  now: Date;
  funnel: FunnelCounts;
  kpi: Kpi;
  /** Tylko identyfikatory (np. UUID leada); nigdy adresy ani nazwiska. */
  attentionRefs: string[];
  llmSummary?: string;
}

const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/g;

export function buildMorningReport(i: ReportInput): string | null {
  if (!isReportWindow(i.now)) return null;
  const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
  const lines = [
    `Raport poranny ${i.now.toISOString().slice(0, 10)}`,
    `Leady: ${i.funnel.leads}, szkice: ${i.funnel.drafted}, zatwierdzone: ${i.funnel.approved}, wyslane: ${i.funnel.sent}, odpowiedzi: ${i.funnel.replied}`,
    `Zatwierdzenia bez edycji: ${pct(i.kpi.approvalWithoutEditRate)}; odpowiedzi: ${pct(i.kpi.replyRate)}; koszt na lead (grosze): ${i.kpi.costPerLeadMinor}`,
    `Wymaga uwagi (referencje): ${i.attentionRefs.length === 0 ? 'brak' : i.attentionRefs.join(', ')}`,
  ];
  if (i.llmSummary) lines.push(`${LLM_DRAFT_LABEL} ${i.llmSummary.replace(EMAIL_RE, '[ukryto]')}`);
  return lines.join('\n');
}
