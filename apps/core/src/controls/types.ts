import { intentSubject } from '@acos/contracts';
// W50 Task 8: katalog kontroli wewnetrznych (COSO), testy skutecznosci, powiazanie z ryzykami.

export type ControlKind = 'preventive' | 'detective' | 'corrective';
export const CONTROL_KINDS: readonly ControlKind[] = ['preventive', 'detective', 'corrective'];

export type ControlFrequency = 'monthly' | 'quarterly' | 'annual';
export const CONTROL_FREQUENCIES: readonly ControlFrequency[] = ['monthly', 'quarterly', 'annual'];
/** Maksymalny odstep miedzy testami (dni) per czestotliwosc. */
export const FREQUENCY_DAYS: Record<ControlFrequency, number> = { monthly: 31, quarterly: 92, annual: 366 };

export type ControlStatus = 'draft' | 'active' | 'retired';
export type TestResult = 'effective' | 'partial' | 'ineffective';
export const TEST_RESULTS: readonly TestResult[] = ['effective', 'partial', 'ineffective'];

export interface Control {
  id: string;
  title: string;
  objective: string;
  ownerId: string;
  kind: ControlKind;
  frequency: ControlFrequency;
  status: ControlStatus;
  approvedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ControlTest {
  id: string;
  controlId: string;
  result: TestResult;
  testedBy: string;
  testedAt: string;
  evidenceRef: string | null;
}

export interface ControlRiskLink {
  controlId: string;
  riskId: string;
  createdAt: string;
}

/** Wiersz macierzy ryzyk i kontroli. */
export interface MatrixRow {
  riskId: string;
  controls: Array<{ controlId: string; lastResult: TestResult | null }>;
  /** true gdy brak aktywnej kontroli z ostatnim wynikiem effective. */
  uncovered: boolean;
}

/** Intencja aktywacji kontroli oraz sygnal niedomagania kontroli (zawsze decyzja czlowieka). */
export const CONTROL_ACTIVATE_INTENT = intentSubject('controls', 'activate');
export const CONTROL_DEFICIENCY_INTENT = intentSubject('controls', 'deficiency');
export const CONTROLS_AGENT_ID = '00000000-0000-4000-8000-000000000360';
