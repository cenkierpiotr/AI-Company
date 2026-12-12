import { intentSubject } from '@acos/contracts';
// W50 Task 1-2: rejestr ryzyk (ISO 31000). Skale 1-5 (bez jednostek), ocena = prawdopodobienstwo x wplyw.

export type RiskCategory = 'strategic' | 'operational' | 'financial' | 'compliance' | 'it' | 'legal';
export const RISK_CATEGORIES: readonly RiskCategory[] = ['strategic', 'operational', 'financial', 'compliance', 'it', 'legal'];

export type RiskTreatment = 'mitigate' | 'transfer' | 'avoid' | 'accept';
export const RISK_TREATMENTS: readonly RiskTreatment[] = ['mitigate', 'transfer', 'avoid', 'accept'];

export type RiskStatus = 'identified' | 'assessed' | 'treatment_proposed' | 'treated' | 'accepted' | 'closed';

export const SCALE_MIN = 1;
export const SCALE_MAX = 5;

export interface Risk {
  id: string;
  title: string;
  category: RiskCategory;
  ownerId: string;
  likelihood: number | null;
  impact: number | null;
  /** likelihood * impact; null przed oceną. */
  score: number | null;
  status: RiskStatus;
  treatment: RiskTreatment | null;
  decidedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Apetyt na ryzyko per kategoria: najwyzsza akceptowalna ocena (1-25). */
export interface RiskAppetite {
  category: RiskCategory;
  maxScore: number;
  setBy: string;
  setAt: string;
}

export type RiskLinkKind = 'dpia' | 'project' | 'process';
export const RISK_LINK_KINDS: readonly RiskLinkKind[] = ['dpia', 'project', 'process'];

export interface RiskLink {
  riskId: string;
  kind: RiskLinkKind;
  refId: string;
  createdAt: string;
}

export interface HeatCell {
  likelihood: number;
  impact: number;
  count: number;
}

/** Intencja akceptacji ryzyka powyzej apetytu (zawsze decyzja czlowieka). */
export const RISK_ACCEPT_INTENT = intentSubject('risk', 'accept');
export const RISK_AGENT_ID = '00000000-0000-4000-8000-000000000350';
