import { intentSubject } from '@acos/contracts';
// W49 lean-sixsigma: typy projektow DMAIC. Dane osobowe (sponsor, black belt) tylko jako odnosnik (*Ref) do pii_vault.

export type LeanErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class LeanSixsigmaError extends Error {
  constructor(
    readonly code: LeanErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'LeanSixsigmaError';
  }
}

export type DmaicPhase = 'define' | 'measure' | 'analyze' | 'improve' | 'control' | 'closed';
export const DMAIC_PHASES: readonly DmaicPhase[] = ['define', 'measure', 'analyze', 'improve', 'control', 'closed'];
export const nextPhase = (p: DmaicPhase): DmaicPhase | undefined => DMAIC_PHASES[DMAIC_PHASES.indexOf(p) + 1];

export interface LeanProject {
  id: string;
  title: string;
  problem: string | null;
  goal: string | null;
  sponsorRef: string | null;
  blackBeltRef: string | null;
  phase: DmaicPhase;
  /** Referencja kb po publikacji wynikow (tylko po zamknieciu). */
  kbRef: string | null;
  createdAt: string;
  updatedAt: string;
}

export type MetricDirection = 'lower_better' | 'higher_better';
export const METRIC_DIRECTIONS: readonly MetricDirection[] = ['lower_better', 'higher_better'];

export interface Metric {
  id: string;
  projectId: string;
  name: string;
  unit: string;
  baseline: number | null;
  target: number | null;
  direction: MetricDirection;
  createdAt: string;
}

export type MeasurementStage = 'before' | 'after' | 'control';
export const MEASUREMENT_STAGES: readonly MeasurementStage[] = ['before', 'after', 'control'];

export interface Measurement {
  id: string;
  metricId: string;
  projectId: string;
  stage: MeasurementStage;
  value: number;
  /** Data pomiaru YYYY-MM-DD. */
  measuredOn: string;
  createdAt: string;
}

export type CauseKind = 'why5' | 'pareto';
export const CAUSE_KINDS: readonly CauseKind[] = ['why5', 'pareto'];

export interface Cause {
  id: string;
  projectId: string;
  kind: CauseKind;
  cause: string;
  /** Pareto: czestosc wystapien (>= 0). 5 Why: poziom "dlaczego" 1-5 zapisany w whyLevel, czestosc 0. */
  frequency: number;
  whyLevel: number | null;
  isRoot: boolean;
  createdAt: string;
}

export type GateStatus = 'pending' | 'approved' | 'rejected';
export interface Gate {
  id: string;
  projectId: string;
  fromPhase: DmaicPhase;
  toPhase: DmaicPhase;
  status: GateStatus;
  proposedBy: string;
  decidedBy: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export type BenefitStatus = 'draft' | 'confirmed';
/** Opisowa korzysc (np. oszczednosc) w groszach; stwierdzenie faktu dopiero po potwierdzeniu czlowieka. */
export interface Benefit {
  id: string;
  projectId: string;
  description: string;
  amountMinor: number;
  status: BenefitStatus;
  confirmedBy: string | null;
  createdAt: string;
}

export interface ParetoRow {
  cause: string;
  frequency: number;
  /** Udzial w calosci, 0-100, 2 miejsca. */
  share: number;
  /** Udzial skumulowany, 0-100, 2 miejsca. */
  cumulative: number;
}

/** Intencja bramki: agent tylko proponuje przejscie, decyzja zawsze czlowieka (inbox). */
export const LEAN_GATE_INTENT = intentSubject('lean_sixsigma', 'gate_approval');
export const LEAN_DMAIC_ANALYST_ID = '00000000-0000-4000-8000-000000004935';
