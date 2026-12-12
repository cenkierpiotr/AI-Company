import { intentSubject } from '@acos/contracts';
// W49 Task 1-4, 7: typy modulu projects (PMO). Dane osobowe tylko jako odnosniki (uuid osoby), bez nazwisk i plac.

export type Methodology = 'waterfall' | 'prince2' | 'pmbok';
export const METHODOLOGIES: readonly Methodology[] = ['waterfall', 'prince2', 'pmbok'];

/** Fazy (etapy) z bramkami wg metodyki. Kolejnosc = kolejnosc przechodzenia przez bramki. */
export const METHODOLOGY_PHASES: Readonly<Record<Methodology, readonly string[]>> = {
  waterfall: ['requirements', 'design', 'implementation', 'testing', 'deployment'],
  prince2: ['starting_up', 'initiating', 'controlling_stage', 'managing_delivery', 'closing'],
  pmbok: ['initiating', 'planning', 'executing', 'monitoring', 'closing'],
};
export const ALL_PHASES: readonly string[] = [...new Set(Object.values(METHODOLOGY_PHASES).flat())];

export type ProjectStatus = 'draft' | 'proposed' | 'active' | 'closed';
export type GateStatus = 'open' | 'review' | 'passed' | 'rejected';
export type WbsStatus = 'todo' | 'in_progress' | 'done';
export const WBS_STATUSES: readonly WbsStatus[] = ['todo', 'in_progress', 'done'];

export interface Project {
  id: string;
  /** Unikalny kod projektu (idempotencja zalozenia). */
  code: string;
  name: string;
  methodology: Methodology;
  status: ProjectStatus;
  currentPhase: string | null;
  /** Odnosniki do osob; null po wniosku RODO o usuniecie. */
  sponsorId: string | null;
  managerId: string | null;
  startDate: string;
  createdAt: string;
  approvedBy: string | null;
  approvedAt: string | null;
}

export interface PhaseGate {
  projectId: string;
  phase: string;
  status: GateStatus;
  decidedBy: string | null;
  decidedAt: string | null;
}

export interface WbsItem {
  id: string;
  projectId: string;
  parentId: string | null;
  /** Kod hierarchiczny, np. "2.1". */
  code: string;
  name: string;
  phase: string;
  /** Czas trwania w dniach kalendarzowych (>= 1); dotyczy lisci. */
  durationDays: number;
  status: WbsStatus;
  createdAt: string;
}

export interface Milestone {
  id: string;
  projectId: string;
  name: string;
  phase: string;
  dueDate: string;
  /** Podstawa fakturowania po odbiorze (kwota w jednostkach minor, bez waluty); null = nie fakturowany. */
  billingMinor: number | null;
  reachedAt: string | null;
  reachedBy: string | null;
}

export interface Dependency {
  projectId: string;
  predecessorId: string;
  successorId: string;
  /** Typ FS (zakonczenie-start) z opoznieniem w dniach. */
  lagDays: number;
}

export type ResourceKind = 'human' | 'agent';
export interface ProjectResource {
  id: string;
  projectId: string;
  kind: ResourceKind;
  /** Odnosnik do osoby (pii_vault/org) lub agenta; null po RODO. */
  refId: string | null;
  role: ResourceRole;
  /** Dzienna pojemnosc w punktach obciazenia (liczba calkowita 1-100). */
  capacityPerDay: number;
}
export const RESOURCE_ROLES = ['manager', 'analyst', 'developer', 'tester', 'coordinator', 'agent'] as const;
export type ResourceRole = (typeof RESOURCE_ROLES)[number];

export interface Absence {
  id: string;
  resourceId: string;
  fromDate: string;
  toDate: string;
}

export type AssignmentStatus = 'proposed' | 'confirmed';
export interface Assignment {
  id: string;
  projectId: string;
  taskId: string;
  resourceId: string;
  loadPerDay: number;
  status: AssignmentStatus;
  confirmedBy: string | null;
  createdAt: string;
}

export type BudgetCategory = 'labor' | 'materials' | 'external' | 'other';
export const BUDGET_CATEGORIES: readonly BudgetCategory[] = ['labor', 'materials', 'external', 'other'];
export type BudgetStatus = 'draft' | 'submitted' | 'approved';

export interface ProjectBudget {
  projectId: string;
  status: BudgetStatus;
  approvedBy: string | null;
  approvedAt: string | null;
  overrunNotifiedAt: string | null;
}
export interface BudgetLine {
  projectId: string;
  category: BudgetCategory;
  plannedMinor: number;
}
export interface CostActual {
  projectId: string;
  /** Referencja wpisu w ksiedze (ledger); klucz idempotencji. */
  entryRef: string;
  category: BudgetCategory;
  amountMinor: number;
  syncedAt: string;
}

export type AcceptanceStatus = 'draft' | 'pending_signature' | 'signed' | 'rejected';
export const REJECTION_REASONS = ['scope_incomplete', 'quality', 'documents_missing', 'other'] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

export interface Acceptance {
  id: string;
  projectId: string;
  milestoneId: string;
  status: AcceptanceStatus;
  /** Skrot (sha-256) tresci protokolu; podpis dotyczy dokladnie tej tresci. */
  protocolSha256: string;
  preparedBy: string;
  signedBy: string | null;
  signedAt: string | null;
  rejectedBy: string | null;
  rejectionReason: RejectionReason | null;
  createdAt: string;
}
export interface InvoiceDraft {
  id: string;
  acceptanceId: string;
  projectId: string;
  draftRef: string;
  amountMinor: number;
  createdAt: string;
}

export const PROJECT_CHARTER_INTENT = intentSubject('projects', 'charter');
export const PROJECT_GATE_INTENT = intentSubject('projects', 'gate');
export const PROJECT_BUDGET_INTENT = intentSubject('projects', 'budget');
export const PROJECT_OVERRUN_INTENT = intentSubject('projects', 'overrun');
export const PROJECT_ACCEPTANCE_INTENT = intentSubject('projects', 'acceptance');
export const PROJECT_INVOICE_INTENT = intentSubject('projects', 'invoice');
export const PROJECTS_AGENT_ID = '00000000-0000-4000-8000-000000004901';
