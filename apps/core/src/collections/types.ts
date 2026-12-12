// W47 Task 4: typy windykacji. Kwoty to calkowite jednostki podstawowe (bez walut), daty ISO.
import { intentSubject } from '@acos/contracts';
export type ReceivableStatus = 'open' | 'in_settlement' | 'settled';
export type DunningStep = 'polite' | 'reminder' | 'demand';
export const DUNNING_STEPS: readonly DunningStep[] = ['polite', 'reminder', 'demand'];
/** Dni po terminie, od ktorych obowiazuje dany krok. */
export const DUNNING_THRESHOLDS: Record<DunningStep, number> = { polite: 1, reminder: 7, demand: 14 };

export interface Receivable {
  id: string;
  debtorRef: string;
  invoiceNumber: string;
  amountMinor: number;
  balanceMinor: number;
  dueDate: string;
  status: ReceivableStatus;
  createdAt: string;
}

export interface BankTx {
  id: string;
  /** Tytul przelewu; dopasowanie po numerze faktury. */
  reference: string;
  amountMinor: number;
}

export type MatchStatus = 'matched' | 'applied' | 'unmatched';
export interface BankMatch {
  txId: string;
  receivableId: string | null;
  amountMinor: number;
  status: MatchStatus;
  receivedAt: string;
}

export type DraftStatus = 'draft' | 'approved' | 'cancelled';
export interface DunningDraft {
  id: string;
  receivableId: string;
  step: DunningStep;
  status: DraftStatus;
  body: string;
  createdAt: string;
}

export interface Installment {
  dueDate: string;
  amountMinor: number;
}
export type SettlementStatus = 'proposed' | 'approved' | 'rejected';
export interface Settlement {
  id: string;
  receivableId: string;
  status: SettlementStatus;
  installments: Installment[];
  proposedBy: string;
  decidedBy: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface Actor {
  id: string;
  kind: 'human' | 'agent';
}

export const INTENT_SETTLEMENT_APPROVE = intentSubject('settlement', 'approve');
export const INTENT_DUNNING_SEND = intentSubject('dunning', 'send');
