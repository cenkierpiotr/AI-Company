import { intentSubject } from '@acos/contracts';

// W52 Task 5: portale zewnetrzne (klient, dostawca, kandydat). TYLKO ODCZYT I DRAFTY: nic nie jest publikowane ani wysylane na zewnatrz.
// Brak statusu `published`, brak portu wysylki. Draft moze byc najwyzej oddany do przegladu czlowieka (inbox) albo odrzucony.
// Bez danych osobowych: podmiot, temat i notatka to kody referencyjne.

export const REF = /^[A-Za-z0-9:_./-]{1,100}$/;
export const MAX_SNAPSHOT_ITEMS = 100;

export const PORTALS_DRAFT_REVIEW_INTENT = intentSubject('portals', 'draft_review');
export const PORTALS_AGENT_ID = '00000000-0000-4000-8000-000000095501';

export type PortalKind = 'client' | 'supplier' | 'candidate';
export type AccountStatus = 'active' | 'suspended';
export type DraftKind = 'message' | 'document_request' | 'status_note';
export type DraftStatus = 'draft' | 'ready_for_review' | 'discarded';
export type ViewKind = 'orders' | 'purchase_orders' | 'application_status';

export const VIEW_BY_KIND: Readonly<Record<PortalKind, ViewKind>> = { client: 'orders', supplier: 'purchase_orders', candidate: 'application_status' };

export interface PortalAccount {
  id: string;
  ref: string;
  kind: PortalKind;
  subjectRef: string;
  status: AccountStatus;
  createdAt: string;
}
export interface PortalDraft {
  id: string;
  ref: string;
  accountId: string;
  draftKind: DraftKind;
  topicCode: string;
  noteRef: string | null;
  status: DraftStatus;
  reviewedBy: string | null;
  createdAt: string;
}
export interface PortalAccessEntry {
  id: string;
  accountId: string;
  viewKind: ViewKind;
  actorId: string;
  createdAt: string;
}
export interface Actor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export type PortalsErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class PortalsError extends Error {
  constructor(
    readonly code: PortalsErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PortalsError';
  }
}
