import { intentSubject } from '@acos/contracts';

// W47 Task 5: typy działu prawnego. Treści syntetyczne (firma Lumera), strony umów jako referencje.
export type ContractStatus = 'draft' | 'deviations' | 'ready' | 'sign_requested' | 'signed';
export type DeviationKind = 'missing' | 'altered';

export interface Clause {
  id: string;
  title: string;
  /** Wzorcowa treść klauzuli; kontrola sprawdza jej obecność w umowie (po normalizacji białych znaków). */
  text: string;
}

export interface ContractTemplate {
  id: string;
  title: string;
  /** Treść z placeholderami {{nazwa}}; klauzule są doklejane przez kod. */
  body: string;
  clauses: Clause[];
}

export interface Deviation {
  clauseId: string;
  kind: DeviationKind;
}

export interface Contract {
  id: string;
  templateId: string;
  dedupKey: string;
  title: string;
  body: string;
  status: ContractStatus;
  authorKind: 'human' | 'agent';
  authorId: string;
  deviations: Deviation[];
  createdAt: string;
}

export type SignatureStatus = 'requested' | 'signed' | 'rejected';
export interface SignatureRequest {
  id: string;
  contractId: string;
  requestedBy: string;
  status: SignatureStatus;
  decidedBy: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface Actor {
  id: string;
  kind: 'human' | 'agent';
}

export const INTENT_CONTRACT_SIGN = intentSubject('contract', 'sign');
export const INTENT_CONTRACT_DEVIATION = intentSubject('contract', 'deviation');
