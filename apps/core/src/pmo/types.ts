import { intentSubject } from '@acos/contracts';
// W49 Task 5/6/8: typy modulu PMO. Dane osobowe interesariuszy leza w pii_vault; tu tylko odnosnik (personRef).

export type RiskCategory = 'schedule' | 'scope' | 'budget' | 'quality' | 'resource' | 'external';
export const RISK_CATEGORIES: readonly RiskCategory[] = ['schedule', 'scope', 'budget', 'quality', 'resource', 'external'];
export type RiskStatus = 'open' | 'mitigating' | 'accepted' | 'closed';
export type RiskLevel = 'low' | 'medium' | 'high';

export interface Risk {
  id: string;
  projectId: string;
  projectTitle: string;
  title: string;
  category: RiskCategory;
  probability: number;
  impact: number;
  score: number;
  status: RiskStatus;
  mitigation: string | null;
  ownerRef: string | null;
  decidedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export type StakeholderRole = 'sponsor' | 'owner' | 'team' | 'customer' | 'supplier' | 'regulator';
export const STAKEHOLDER_ROLES: readonly StakeholderRole[] = ['sponsor', 'owner', 'team', 'customer', 'supplier', 'regulator'];
export type EngagementStrategy = 'manage_closely' | 'keep_satisfied' | 'keep_informed' | 'monitor';

export interface Stakeholder {
  id: string;
  projectId: string;
  personRef: string;
  role: StakeholderRole;
  influence: number;
  interest: number;
  createdAt: string;
}

export type CommChannel = 'email' | 'meeting' | 'report' | 'chat';
export type CommCadence = 'weekly' | 'biweekly' | 'monthly' | 'milestone';
export const COMM_CHANNELS: readonly CommChannel[] = ['email', 'meeting', 'report', 'chat'];
export const COMM_CADENCES: readonly CommCadence[] = ['weekly', 'biweekly', 'monthly', 'milestone'];

export interface CommItem {
  id: string;
  projectId: string;
  stakeholderId: string;
  topic: string;
  channel: CommChannel;
  cadence: CommCadence;
  status: 'draft' | 'approved';
  approvedBy: string | null;
  createdAt: string;
  approvedAt: string | null;
}

export type ImpactLevel = 'none' | 'low' | 'medium' | 'high';
export const IMPACT_LEVELS: readonly ImpactLevel[] = ['none', 'low', 'medium', 'high'];
export type ChangeStatus = 'submitted' | 'analyzed' | 'approved' | 'rejected';

export interface ChangeRequest {
  id: string;
  projectId: string;
  projectTitle: string;
  title: string;
  description: string;
  status: ChangeStatus;
  impactSchedule: ImpactLevel | null;
  impactScope: ImpactLevel | null;
  impactBudget: ImpactLevel | null;
  impactRisk: ImpactLevel | null;
  impactOverall: ImpactLevel | null;
  analysis: string | null;
  requestedBy: string;
  analyzedBy: string | null;
  decidedBy: string | null;
  createdAt: string;
  analyzedAt: string | null;
  decidedAt: string | null;
}

export interface Retro {
  id: string;
  projectId: string;
  projectTitle: string;
  heldOn: string;
  status: 'open' | 'closed';
  closedBy: string | null;
  createdAt: string;
}
export type RetroItemKind = 'went_well' | 'improve' | 'action';
export const RETRO_KINDS: readonly RetroItemKind[] = ['went_well', 'improve', 'action'];
export interface RetroItem {
  id: string;
  retroId: string;
  kind: RetroItemKind;
  body: string;
  createdAt: string;
}

export type LessonStatus = 'draft' | 'approved' | 'rejected' | 'published';
export interface Lesson {
  id: string;
  projectId: string;
  retroId: string;
  title: string;
  body: string;
  status: LessonStatus;
  decidedBy: string | null;
  kbRef: string | null;
  createdAt: string;
}

/** Intencje, ktore agent tylko proponuje; decyzja zawsze po stronie czlowieka (inbox). */
export const PMO_CHANGE_INTENT = intentSubject('pmo', 'change_decision');
export const PMO_LESSON_INTENT = intentSubject('pmo', 'lesson_publish');
export const PMO_CHANGE_ANALYST_ID = '00000000-0000-4000-8000-000000004901';
export const PMO_RETRO_AGENT_ID = '00000000-0000-4000-8000-000000004902';

export const riskLevel = (score: number): RiskLevel => (score >= 13 ? 'high' : score >= 5 ? 'medium' : 'low');

export const engagementStrategy = (influence: number, interest: number): EngagementStrategy =>
  influence >= 4 && interest >= 4 ? 'manage_closely' : influence >= 4 ? 'keep_satisfied' : interest >= 4 ? 'keep_informed' : 'monitor';
