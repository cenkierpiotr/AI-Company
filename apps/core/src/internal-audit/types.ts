import { intentSubject } from '@acos/contracts';
// W51 Task 6: audyt wewnetrzny: plan, ustalenia, dzialania naprawcze, raport. Daty jako YYYY-MM-DD.

export type AuditStatus = 'planned' | 'in_progress' | 'reported';
export type Severity = 'low' | 'medium' | 'high';
export const SEVERITIES: readonly Severity[] = ['low', 'medium', 'high'];
export type FindingStatus = 'open' | 'closed';
export type ActionStatus = 'open' | 'done';
export type ReportStatus = 'draft' | 'final';

export interface IaAudit {
  id: string;
  title: string;
  scope: string;
  /** Kontrola objeta audytem (opcjonalnie). */
  controlId: string | null;
  auditorId: string;
  plannedFor: string;
  status: AuditStatus;
  createdAt: string;
  updatedAt: string;
}

export interface Finding {
  id: string;
  auditId: string;
  title: string;
  severity: Severity;
  status: FindingStatus;
  closedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RemediationAction {
  id: string;
  findingId: string;
  description: string;
  ownerId: string;
  dueDate: string;
  status: ActionStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AuditReport {
  auditId: string;
  body: string;
  status: ReportStatus;
  draftedBy: string;
  finalBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Intencje: zamkniecie ustalenia i zatwierdzenie raportu koncowego (zawsze czlowiek). */
export const IA_CLOSE_FINDING_INTENT = intentSubject('internal_audit', 'close_finding');
export const IA_FINAL_REPORT_INTENT = intentSubject('internal_audit', 'final_report');
export const IA_AGENT_ID = '00000000-0000-4000-8000-000000000370';
