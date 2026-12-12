import { intentSubject } from '@acos/contracts';
// W50 Task 4: typy modulu strategii (OKR, KPI). Wartosci to liczby calkowite bez jednostek; brak danych osobowych.

export type ObjectiveStatus = 'draft' | 'active' | 'closed';
export type KpiDirection = 'up' | 'down';

export interface Objective {
  id: string;
  period: string;
  title: string;
  status: ObjectiveStatus;
  ownerRef: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
}

export interface KeyResult {
  id: string;
  objectiveId: string;
  title: string;
  targetValue: number;
  startValue: number;
  currentValue: number;
  updatedAt: string;
}

export interface Kpi {
  id: string;
  code: string;
  name: string;
  direction: KpiDirection;
  target: number;
  createdAt: string;
}

export interface KpiReading {
  kpiId: string;
  period: string;
  value: number;
}

/** Port odczytu KPI (produkcja: hurtownia/ksiega; testy: FakeKpiPort). */
export interface KpiPort {
  valueFor(kpiCode: string, period: string): Promise<number | null>;
}

export class FakeKpiPort implements KpiPort {
  readonly values = new Map<string, number>();
  calls = 0;
  set(kpiCode: string, period: string, value: number): void {
    this.values.set(`${kpiCode}|${period}`, value);
  }
  async valueFor(kpiCode: string, period: string): Promise<number | null> {
    this.calls += 1;
    return this.values.get(`${kpiCode}|${period}`) ?? null;
  }
}

/** Aktywacja celow i alert KPI: zawsze pozycja inboxu dla czlowieka. */
export const STRATEGY_ACTIVATE_INTENT = intentSubject('strategy', 'activate');
export const STRATEGY_KPI_ALERT_INTENT = intentSubject('strategy', 'kpi_alert');
export const STRATEGY_AGENT_ID = '00000000-0000-4000-8000-000000000761';
export const ACTIVATION_MARK = 'activation';
