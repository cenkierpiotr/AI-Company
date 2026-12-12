import { intentSubject } from '@acos/contracts';
// W47 Task 6: typy modulu HR. Dane osobowe kandydata/pracownika leza w pii_vault; tu tylko odnosniki (personRef/personId).

export type LegalBasis = 'consent' | 'pre_contract' | 'legitimate_interest';
export const LEGAL_BASES: readonly LegalBasis[] = ['consent', 'pre_contract', 'legitimate_interest'];

export type CandidateStatus = 'registered' | 'screened' | 'interview' | 'offer_proposed' | 'rejected' | 'hired' | 'anonymized';
export type Recommendation = 'advance' | 'hold' | 'reject';
export type OnboardingItem = 'accounts' | 'equipment_sale' | 'trainings';
export const ONBOARDING_ITEMS: readonly OnboardingItem[] = ['accounts', 'equipment_sale', 'trainings'];
export type LeaveStatus = 'requested' | 'approved' | 'rejected';

export interface Position {
  id: string;
  title: string;
  status: 'open' | 'closed';
  openedAt: string;
}

export interface Candidate {
  id: string;
  positionId: string;
  /** Odnosnik do pii_vault; null po anonimizacji. */
  personRef: string | null;
  legalBasis: LegalBasis;
  retentionUntil: string;
  status: CandidateStatus;
  recommendation: Recommendation | null;
  decidedBy: string | null;
  registeredAt: string;
  anonymizedAt: string | null;
}

export interface Interview {
  id: string;
  candidateId: string;
  slotAt: string;
  status: 'scheduled' | 'cancelled';
  createdAt: string;
}

export interface OnboardingRow {
  personId: string;
  item: OnboardingItem;
  status: 'todo' | 'done';
  createdAt: string;
  completedAt: string | null;
}

export interface LeaveRequest {
  id: string;
  personId: string;
  fromDate: string;
  toDate: string;
  status: LeaveStatus;
  decidedBy: string | null;
  createdAt: string;
  decidedAt: string | null;
}

/** Typ intencji i pozycji inboxu dla oferty pracy (zawsze decyzja czlowieka). */
export const HR_OFFER_INTENT = intentSubject('hr', 'offer');
export const HR_AGENT_ID = '00000000-0000-4000-8000-000000000c06';
