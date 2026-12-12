import { intentSubject } from '@acos/contracts';
import type { DepartmentCode, ProfileId } from '../profiles/types.js';
// W48 Industry: pakiety branzowe nad modulem profiles. Pakiet = dzialy, procesy, role agentow, compliance i rekomendowane flagi.
// Dane syntetyczne. Bez cen, walut i jednostek. Pakiety leza w industry/*.yaml (walidowane schematem zod).

export type IndustryId = 'services_it' | 'commerce' | 'manufacturing' | 'construction' | 'healthcare' | 'finance' | 'education' | 'ngo';
export const INDUSTRY_IDS: readonly IndustryId[] = ['services_it', 'commerce', 'manufacturing', 'construction', 'healthcare', 'finance', 'education', 'ngo'];

export const COMPLIANCE_CODES = [
  'rodo', 'ai_act', 'ksef', 'jpk_vat', 'bhp', 'kodeks_pracy', 'prawo_budowlane', 'pzp', 'dane_zdrowotne', 'wyroby_medyczne', 'aml', 'knf', 'psd2', 'dora',
  'prawo_oswiatowe', 'ochrona_maloletnich', 'sprawozdawczosc_ngo', 'ustawa_pozytek', 'ce_reach', 'iso_9001', 'iso_27001', 'gmp',
] as const;
export type ComplianceCode = (typeof COMPLIANCE_CODES)[number];

/** Flagi modulow, ktore pakiet moze rekomendowac. Flag wykonawczych (np. BANK_EXEC, KSEF_WRITE) pakiet nigdy nie wlacza. */
export const RECOMMENDABLE_FLAGS = [
  'AUTHORITIES_ENABLED', 'BUDGETING_ENABLED', 'ERP_IMPORT_ENABLED', 'HR_ENABLED', 'ISMS_ENABLED', 'LEDGER_ENABLED',
  'LOGISTICS_ENABLED', 'PMO_ENABLED', 'PR_ENABLED', 'PROCUREMENT_ENABLED', 'RISK_ENABLED', 'SUPPORT_ENABLED',
] as const;
export type RecommendableFlag = (typeof RECOMMENDABLE_FLAGS)[number];

export interface IndustryPack {
  id: IndustryId;
  label: string;
  description: string;
  minProfile: ProfileId;
  departments: readonly DepartmentCode[];
  processes: readonly string[];
  agentRoles: readonly string[];
  compliance: readonly ComplianceCode[];
  flags: Readonly<Partial<Record<RecommendableFlag, boolean>>>;
}

export interface IndustrySelection {
  industry: IndustryId;
  updatedAt: string;
  updatedBy: string;
}

export interface IndustryApplyLogEntry {
  id: string;
  industry: IndustryId;
  mode: IndustryMode;
  departmentsAdded: number;
  appliedAt: string;
  appliedBy: string;
}

/** draft (domyslnie, ADR-0023): zapis wyboru i plan, bez zmian w rejestrze dzialow. live: dodatkowo wlacza brakujace dzialy. */
export type IndustryMode = 'draft' | 'live';

export interface IndustryPlan {
  industry: IndustryId;
  enableDepartments: DepartmentCode[];
  alreadyEnabled: DepartmentCode[];
  processes: string[];
  agentRoles: string[];
  compliance: ComplianceCode[];
  recommendedFlags: Record<string, boolean>;
  /** true gdy biezacy profil firmy jest mniejszy niz minimalny dla branzy (tylko ostrzezenie). */
  profileBelowMinimum: boolean;
}

export const INDUSTRY_APPLY_INTENT = intentSubject('industry', 'apply');
export const INDUSTRY_AGENT_ID = '00000000-0000-4000-8000-000000048002';
