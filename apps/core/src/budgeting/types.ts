import { intentSubject } from '@acos/contracts';
// W50 Task 3: typy modulu budzetowania. Kwoty to liczby calkowite (bez waluty); brak danych osobowych.

export type BudgetStatus = 'draft' | 'approved';
export type CostCenterStatus = 'open' | 'closed';

export interface CostCenter {
  id: string;
  code: string;
  name: string;
  status: CostCenterStatus;
  createdAt: string;
}

export interface Budget {
  id: string;
  fiscalYear: number;
  costCenterId: string;
  status: BudgetStatus;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
}

/** Plan na miesiac (1-12) w ramach budzetu. */
export interface BudgetLine {
  budgetId: string;
  month: number;
  planMinor: number;
}

/** Wykonanie (z ksiegi, przez port) dla centrum kosztow i okresu RRRR-MM. */
export interface Actual {
  costCenterId: string;
  period: string;
  actualMinor: number;
}

export interface ForecastLine {
  budgetId: string;
  month: number;
  forecastMinor: number;
  computedAt: string;
}

export interface VariancePoint {
  month: number;
  planMinor: number;
  actualMinor: number | null;
  deltaMinor: number | null;
  /** Odchylenie w punktach bazowych planu; null gdy plan = 0 lub brak wykonania. */
  deltaBps: number | null;
}

/** Port wykonania budzetu (produkcja: ksiega glowna; testy: FakeActualsPort). */
export interface ActualsPort {
  actualFor(costCenterCode: string, period: string): Promise<number | null>;
}

export class FakeActualsPort implements ActualsPort {
  readonly values = new Map<string, number>();
  calls = 0;
  set(costCenterCode: string, period: string, minor: number): void {
    this.values.set(`${costCenterCode}|${period}`, minor);
  }
  async actualFor(costCenterCode: string, period: string): Promise<number | null> {
    this.calls += 1;
    return this.values.get(`${costCenterCode}|${period}`) ?? null;
  }
}

/** Zatwierdzenie budzetu i alert odchylen: zawsze pozycja inboxu dla czlowieka. */
export const BUDGET_APPROVE_INTENT = intentSubject('budgeting', 'approve');
export const BUDGET_VARIANCE_INTENT = intentSubject('budgeting', 'variance');
export const BUDGETING_AGENT_ID = '00000000-0000-4000-8000-000000000701';
