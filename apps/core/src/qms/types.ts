import { intentSubject } from '@acos/contracts';
// W51 Task 4: typy modulu QMS (ISO 9001): niezgodnosci, CAPA, przeglady zarzadzania.

export const NC_KINDS = ['process', 'product', 'supplier', 'audit'] as const;
export type NcKind = (typeof NC_KINDS)[number];
export const SEVERITIES = ['minor', 'major', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];
export const CAPA_KINDS = ['corrective', 'preventive'] as const;
export type CapaKind = (typeof CAPA_KINDS)[number];

export interface Nonconformity {
  id: string;
  kind: NcKind;
  title: string;
  severity: Severity;
  ownerRef: string;
  status: 'open' | 'analysis' | 'closed';
  closedBy: string | null;
  closedAt: string | null;
  createdAt: string;
}

export interface CapaAction {
  id: string;
  ncId: string;
  kind: CapaKind;
  title: string;
  ownerRef: string;
  dueOn: string;
  status: 'planned' | 'in_progress' | 'done' | 'verified';
  verifiedBy: string | null;
  verifiedOn: string | null;
  createdAt: string;
}

export interface QmsReview {
  id: string;
  period: string;
  status: 'draft' | 'proposed' | 'approved';
  openNcCount: number;
  openCapaCount: number;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
}

/** Intencja zatwierdzenia przegladu zarzadzania (zawsze decyzja czlowieka). */
export const QMS_REVIEW_INTENT = intentSubject('qms', 'review_approve');
export const QMS_AGENT_ID = '00000000-0000-4000-8000-000000511001';
