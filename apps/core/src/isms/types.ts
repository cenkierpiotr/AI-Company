import { intentSubject } from '@acos/contracts';
// W51 Task 3: typy modulu ISMS (ISO 27001): aktywa, deklaracja stosowania (SoA), plany BCP/DR i ich testy.

export const ASSET_KINDS = ['information', 'application', 'hardware', 'service', 'facility'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];
/** Kolejnosc rosnaca poufnosci; obnizenie klasyfikacji wymaga czlowieka. */
export const CLASSIFICATIONS = ['public', 'internal', 'confidential', 'restricted'] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];
export const PLAN_KINDS = ['bcp', 'dr'] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];
export const RTO_CLASSES = ['tier1', 'tier2', 'tier3'] as const;
export type RtoClass = (typeof RTO_CLASSES)[number];
export const EXCLUSION_REASONS = ['not_in_scope', 'risk_accepted', 'legal_exclusion'] as const;
export type ExclusionReason = (typeof EXCLUSION_REASONS)[number];
export const IMPLEMENTATIONS = ['implemented', 'planned'] as const;
export type Implementation = (typeof IMPLEMENTATIONS)[number];

export interface Asset {
  id: string;
  kind: AssetKind;
  title: string;
  ownerRef: string;
  classification: Classification;
  status: 'active' | 'retired';
  retiredBy: string | null;
  retiredAt: string | null;
  createdAt: string;
}

export interface SoaDeclaration {
  id: string;
  version: number;
  status: 'draft' | 'proposed' | 'accepted';
  acceptedBy: string | null;
  acceptedAt: string | null;
  createdAt: string;
}

export interface SoaEntry {
  id: string;
  declarationId: string;
  controlRef: string;
  applicable: boolean;
  implementation: Implementation | null;
  exclusionReason: ExclusionReason | null;
  createdAt: string;
}

export interface ContinuityPlan {
  id: string;
  kind: PlanKind;
  title: string;
  assetId: string | null;
  rtoClass: RtoClass;
  testIntervalDays: number;
  ownerRef: string;
  status: 'active' | 'retired';
  createdAt: string;
}

export interface PlanTest {
  id: string;
  planId: string;
  plannedOn: string;
  status: 'planned' | 'passed' | 'failed' | 'cancelled';
  executedBy: string | null;
  executedOn: string | null;
  createdAt: string;
}

/** Intencja akceptacji deklaracji stosowania (zawsze decyzja czlowieka). */
export const ISMS_SOA_INTENT = intentSubject('isms', 'soa_accept');
export const ISMS_AGENT_ID = '00000000-0000-4000-8000-000000510001';
