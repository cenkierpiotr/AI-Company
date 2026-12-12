import { intentSubject } from '@acos/contracts';
import { ACCIDENT_MIN_RETENTION_DAYS } from '../compliance/retention-minimums.js';
// W51 Task 6: typy modulu BHP i ESG: wypadki, szkolenia, oceny ryzyka zawodowego, wskazniki ESG.
// Dane osobowe: tylko pseudonimowy odnosnik uuid (person_ref), bez opisu zdarzen; retencja RODO w retention_until.

export const ACCIDENT_CATEGORIES = ['fall', 'machinery', 'chemical', 'ergonomic', 'traffic', 'other'] as const;
export type AccidentCategory = (typeof ACCIDENT_CATEGORIES)[number];
export const ACCIDENT_SEVERITIES = ['near_miss', 'minor', 'serious', 'fatal'] as const;
export type AccidentSeverity = (typeof ACCIDENT_SEVERITIES)[number];
export const TRAINING_KINDS = ['initial', 'periodic', 'fire', 'first_aid'] as const;
export type TrainingKind = (typeof TRAINING_KINDS)[number];
export const PILLARS = ['environmental', 'social', 'governance'] as const;
export type Pillar = (typeof PILLARS)[number];
export type RiskLevel = 'low' | 'medium' | 'high';

/** Waznosc szkolenia w dniach wg rodzaju (stala wyliczajaca valid_until). */
export const TRAINING_VALIDITY_DAYS: Record<TrainingKind, number> = { initial: 365, periodic: 1095, fire: 730, first_aid: 1095 };
/** Retencja dokumentacji wypadkowej w dniach od zdarzenia (RODO i przepisy o dokumentacji). */
export const ACCIDENT_RETENTION_DAYS = ACCIDENT_MIN_RETENTION_DAYS;

export interface Accident {
  id: string;
  personRef: string;
  occurredOn: string;
  category: AccidentCategory;
  severity: AccidentSeverity;
  status: 'reported' | 'investigating' | 'closed';
  retentionUntil: string;
  closedBy: string | null;
  closedAt: string | null;
  createdAt: string;
}

export interface Training {
  id: string;
  personRef: string;
  kind: TrainingKind;
  completedOn: string;
  validUntil: string;
  createdAt: string;
}

export interface RiskAssessment {
  id: string;
  workplace: string;
  hazard: string;
  probability: number;
  severity: number;
  score: number;
  level: RiskLevel;
  status: 'draft' | 'proposed' | 'approved';
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
}

export interface EsgIndicator {
  id: string;
  code: string;
  pillar: Pillar;
  name: string;
  period: string;
  value: number;
  status: 'draft' | 'published';
  publishedBy: string | null;
  publishedAt: string | null;
  createdAt: string;
}

/** Intencja zatwierdzenia oceny ryzyka zawodowego (zawsze decyzja czlowieka). */
export const BHP_RISK_INTENT = intentSubject('bhp', 'risk_approve');
export const BHP_AGENT_ID = '00000000-0000-4000-8000-000000513001';
