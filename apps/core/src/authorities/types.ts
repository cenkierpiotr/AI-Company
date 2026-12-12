import { intentSubject } from '@acos/contracts';
// W47 Task 8: typy modulu urzedow. Zgloszenie = szkic w konektorze + decyzja czlowieka; tu zadnych danych osobowych.

export const AUTHORITY_SUBMIT_INTENT = intentSubject('authority', 'submit');
export const AUTHORITY_AGENT_ID = '00000000-0000-4000-8000-000000000c08';

export type FilingKind = 'jpk_v7' | 'zus_dra' | 'edeklaracja';
export const FILING_KINDS: readonly FilingKind[] = ['jpk_v7', 'zus_dra', 'edeklaracja'];
export type FilingStatus = 'draft' | 'pending_approval' | 'submitted' | 'rejected';

export interface Filing {
  id: string;
  kind: FilingKind;
  period: string;
  draftId: string;
  payloadSha256: string;
  entryCount: number;
  status: FilingStatus;
  intentId: string | null;
  decidedBy: string | null;
  receiptRef: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export type DeadlineStatus = 'open' | 'filed';
export interface Deadline {
  id: string;
  kind: FilingKind;
  period: string;
  dueDate: string;
  status: DeadlineStatus;
  filingId: string | null;
  createdAt: string;
}

/** Port konektora urzedowego (strukturalny: jpk, zus i e-Deklaracje go implementuja). */
export interface AuthorityConnectorPort {
  prepareFiling(period: string, payload: unknown): Promise<{ draftId: string; entryCount: number; payloadSha256: string; reused: boolean }>;
  submit(draftId: string, approvedBy: string | null): Promise<{ receiptRef: string; reused: boolean }>;
}
export type AuthorityPorts = Record<FilingKind, AuthorityConnectorPort>;

/** Wiersz ksiegi VAT (zrodlo: ksiegi, nie dokumenty ani maile). */
export interface LedgerRow {
  docNo: string;
  counterpartyNip: string;
  netMinor: number;
  vatMinor: number;
  side: 'sales' | 'purchase';
}
