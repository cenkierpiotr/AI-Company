import { intentSubject } from '@acos/contracts';
// W49: typy modulu CHANGE-MGMT (zarzadzanie zmiana organizacyjna). To inna rzecz niz change requests w pmo (zmiany w projekcie).
// Dane osobowe tylko jako odnosnik (sponsorRef); grupy to nazwy dzialow/rol, nie osoby.

export type InitiativeStatus = 'proposed' | 'assessed' | 'approved' | 'rolled_out' | 'closed';
export const INITIATIVE_STATUSES: readonly InitiativeStatus[] = ['proposed', 'assessed', 'approved', 'rolled_out', 'closed'];

export interface Initiative {
  id: string;
  title: string;
  description: string;
  sponsorRef: string;
  goLiveOn: string;
  status: InitiativeStatus;
  assessedBy: string | null;
  approvedBy: string | null;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
}

export type ImpactLevel = 'none' | 'low' | 'medium' | 'high';
export const IMPACT_LEVELS: readonly ImpactLevel[] = ['none', 'low', 'medium', 'high'];

export interface GroupImpact {
  id: string;
  initiativeId: string;
  groupName: string;
  headcount: number;
  impactLevel: ImpactLevel;
  readiness: number;
  createdAt: string;
}

export type CommChannel = 'email' | 'meeting' | 'intranet' | 'chat';
export const COMM_CHANNELS: readonly CommChannel[] = ['email', 'meeting', 'intranet', 'chat'];
export type CommStatus = 'draft' | 'approved' | 'sent';

export interface CommItem {
  id: string;
  initiativeId: string;
  groupName: string;
  message: string;
  channel: CommChannel;
  dueOn: string;
  status: CommStatus;
  approvedBy: string | null;
  approvedAt: string | null;
  sentAt: string | null;
  createdAt: string;
}

export interface AdoptionPoint {
  id: string;
  initiativeId: string;
  groupName: string;
  measuredOn: string;
  adoptionPct: number;
  createdAt: string;
}

export type AdoptionRisk = 'low' | 'medium' | 'high';
export interface ImpactSummary {
  groups: number;
  headcount: number;
  /** Wazony liczba osob wplyw w skali 0-3 (none=0, high=3), 2 miejsca. */
  weightedImpact: number;
  /** Ryzyko adopcji 0-100: wplyw rosnie, gotowosc maleje; wazone liczba osob. */
  adoptionRiskScore: number;
  adoptionRisk: AdoptionRisk;
}

const IMPACT_WEIGHT: Record<ImpactLevel, number> = { none: 0, low: 1, medium: 2, high: 3 };
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Czysta funkcja: wynik zbiorczy oceny wplywu. Brak grup = zero i ryzyko low. */
export function summarizeImpact(groups: readonly Pick<GroupImpact, 'headcount' | 'impactLevel' | 'readiness'>[]): ImpactSummary {
  const headcount = groups.reduce((s, g) => s + g.headcount, 0);
  if (groups.length === 0 || headcount <= 0) return { groups: groups.length, headcount: Math.max(headcount, 0), weightedImpact: 0, adoptionRiskScore: 0, adoptionRisk: 'low' };
  const impact = groups.reduce((s, g) => s + g.headcount * IMPACT_WEIGHT[g.impactLevel], 0);
  // gotowosc 5 = brak ryzyka, 1 = maksimum (4/4)
  const risk = groups.reduce((s, g) => s + g.headcount * (IMPACT_WEIGHT[g.impactLevel] / 3) * ((5 - g.readiness) / 4), 0);
  const adoptionRiskScore = Math.round((risk / headcount) * 100);
  return { groups: groups.length, headcount, weightedImpact: round2(impact / headcount), adoptionRiskScore, adoptionRisk: adoptionRiskScore >= 50 ? 'high' : adoptionRiskScore >= 20 ? 'medium' : 'low' };
}

export type TrendDirection = 'up' | 'down' | 'flat';
export interface AdoptionTrendGroup {
  groupName: string;
  points: { measuredOn: string; adoptionPct: number }[];
  latestPct: number;
  delta: number;
  direction: TrendDirection;
}

/** Czysta funkcja: trend adopcji per grupa (punkty rosnaco po dacie). */
export function adoptionTrend(points: readonly Pick<AdoptionPoint, 'groupName' | 'measuredOn' | 'adoptionPct'>[]): AdoptionTrendGroup[] {
  const by = new Map<string, { measuredOn: string; adoptionPct: number }[]>();
  for (const p of points) by.set(p.groupName, [...(by.get(p.groupName) ?? []), { measuredOn: p.measuredOn, adoptionPct: p.adoptionPct }]);
  return [...by.entries()]
    .map(([groupName, pts]) => {
      const sorted = [...pts].sort((a, b) => a.measuredOn.localeCompare(b.measuredOn));
      const first = sorted[0]?.adoptionPct ?? 0;
      const latestPct = sorted[sorted.length - 1]?.adoptionPct ?? 0;
      const delta = latestPct - first;
      return { groupName, points: sorted, latestPct, delta, direction: (delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat') as TrendDirection };
    })
    .sort((a, b) => a.groupName.localeCompare(b.groupName));
}

/** Intencja decyzji czlowieka o inicjatywie; agent tylko proponuje. */
export const CHANGE_APPROVAL_INTENT = intentSubject('change_mgmt', 'change_approval');
export const CHANGE_IMPACT_ASSESSOR_ID = '00000000-0000-4000-8000-000000004934';
