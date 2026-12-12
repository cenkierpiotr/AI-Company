import { intentSubject } from '@acos/contracts';
// W48 Task 1-4: profile firmy (mikro/mala/srednia/duza + tryb jednoosobowy), rejestr dzialow, pakiety stanowisk i RACI.
// Dane syntetyczne (firma Lumera). Bez cen, walut i jednostek.

export type ProfileId = 'micro' | 'small' | 'medium' | 'large';
export const PROFILE_IDS: readonly ProfileId[] = ['micro', 'small', 'medium', 'large'];

export type DepartmentCode =
  | 'finance'
  | 'p2p'
  | 'compliance'
  | 'audit'
  | 'it'
  | 'sales'
  | 'support'
  | 'marketing'
  | 'hr'
  | 'collections'
  | 'logistics'
  | 'legal'
  | 'authorities';

export const DEPARTMENT_CODES: readonly DepartmentCode[] = ['finance', 'p2p', 'compliance', 'audit', 'it', 'sales', 'support', 'marketing', 'hr', 'collections', 'logistics', 'legal', 'authorities'];
/** Dzialy rdzeniowe (bezpieczenstwo i zgodnosc): nie da sie ich wylaczyc w zadnym profilu. */
export const CORE_DEPARTMENTS: readonly DepartmentCode[] = ['compliance', 'audit', 'finance'];

export const DEPARTMENT_LABELS: Record<DepartmentCode, string> = {
  finance: 'Finanse i księgowość',
  p2p: 'Zakupy (P2P)',
  compliance: 'Compliance',
  audit: 'Audyt i bezpieczeństwo',
  it: 'IT i integracje',
  sales: 'Sprzedaż i CRM',
  support: 'Obsługa klienta',
  marketing: 'Marketing',
  hr: 'HR',
  collections: 'Windykacja',
  logistics: 'Logistyka i magazyn',
  legal: 'Prawny',
  authorities: 'Urzędy',
};

export type HolderKind = 'human' | 'agent';
export type RaciRoleCode = 'R' | 'A' | 'C' | 'I';

export interface PositionTemplate {
  code: string;
  title: string;
  kind: HolderKind;
  department: DepartmentCode;
}

export interface RaciTemplate {
  /** Nazwa procesu (zgodna z processes/*.yaml). */
  process: string;
  positionCode: string;
  role: RaciRoleCode;
}

export interface ProfileDefinition {
  id: ProfileId;
  label: string;
  /** Orientacyjny rozmiar organizacji (liczba osob, zakres); tylko opis. */
  headcount: { min: number; max: number | null };
  departments: readonly DepartmentCode[];
  positions: readonly PositionTemplate[];
  raci: readonly RaciTemplate[];
}

export interface CompanyProfileState {
  profile: ProfileId;
  soloMode: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface DepartmentRow {
  code: DepartmentCode;
  enabled: boolean;
  core: boolean;
  updatedAt: string;
  updatedBy: string | null;
}

export type SignerRole = 'accountant' | 'attorney' | 'trusted_person';
export const SIGNER_ROLES: readonly SignerRole[] = ['accountant', 'attorney', 'trusted_person'];

/** Zewnetrzny drugi podpis w trybie jednoosobowym. Dane osoby leza w pii_vault; tu tylko odnosnik. */
export interface ExternalSigner {
  personRef: string;
  role: SignerRole;
  addedAt: string;
  addedBy: string;
  revokedAt: string | null;
}

export type SeedKind = 'position' | 'process' | 'raci';

export const PROFILE_APPLY_INTENT = intentSubject('profiles', 'apply');
export const PROFILES_AGENT_ID = '00000000-0000-4000-8000-000000048001';
