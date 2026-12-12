import { intentSubject } from '@acos/contracts';
// W50 Task 6: typy modulu plac. Pracownik to uuid (bez nazwisk); kwoty to liczby calkowite bez waluty. Dane placowe: retencja RODO.

export type ContractKind = 'employment' | 'mandate' | 'b2b';
export type RunStatus = 'draft' | 'approved';
export type DraStatus = 'draft' | 'approved';
export type ApprovalKind = 'run' | 'dra';

export interface Employee {
  employeeRef: string;
  contractKind: ContractKind;
  baseMinor: number;
  active: boolean;
  retentionUntil: string | null;
  createdAt: string;
}

export interface Timesheet {
  employeeRef: string;
  period: string;
  hoursWorked: number;
  overtimeHours: number;
  absenceDays: number;
  retentionUntil: string;
}

export interface PayrollRun {
  id: string;
  period: string;
  status: RunStatus;
  approvedBy: string | null;
  approvedAt: string | null;
  retentionUntil: string;
  createdAt: string;
  /** SoD: kto przygotowal liste (null dla list sprzed migracji 0510); tej samej osoby nie wolno zatwierdzic. */
  createdBy: string | null;
}

export interface RunLine {
  runId: string;
  employeeRef: string;
  grossMinor: number;
  deductionsMinor: number;
  netMinor: number;
}

export interface DraDraft {
  id: string;
  runId: string;
  period: string;
  status: DraStatus;
  employeesCount: number;
  totalGrossMinor: number;
  totalDeductionsMinor: number;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
}

/** Szkic polecenia wyplaty: tylko dla zatwierdzonej listy; system niczego nie wysyla. */
export interface PayoutDraft {
  runId: string;
  period: string;
  status: 'draft';
  items: { employeeRef: string; netMinor: number }[];
}

/** Port stawek potracen w punktach bazowych (produkcja: parametry ksiegowe; testy: FakeDeductionsPort). */
export interface DeductionsPort {
  deductionBps(contractKind: ContractKind, period: string): Promise<number>;
}

export class FakeDeductionsPort implements DeductionsPort {
  readonly bps = new Map<ContractKind, number>();
  calls = 0;
  constructor(private readonly fallback = 2000) {}
  async deductionBps(contractKind: ContractKind): Promise<number> {
    this.calls += 1;
    return this.bps.get(contractKind) ?? this.fallback;
  }
}

/** Zatwierdzenie listy plac i szkicu DRA: zawsze pozycja inboxu dla czlowieka (payload bez danych osobowych). */
export const PAYROLL_APPROVE_INTENT = intentSubject('payroll', 'approve');
export const PAYROLL_AGENT_ID = '00000000-0000-4000-8000-000000000781';
