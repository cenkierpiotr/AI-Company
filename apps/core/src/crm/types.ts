// W47-T1: typy modulu CRM i sprzedazy. Dane osobowe kontaktu tylko jako referencja do pii_vault (piiRef).

export type ConsentPurpose = 'marketing' | 'sales';
export const CONSENT_PURPOSES: readonly ConsentPurpose[] = ['marketing', 'sales'];

export type DealStage = 'new' | 'qualified' | 'offer_drafted' | 'offer_approved' | 'won' | 'lost';
export type OfferStatus = 'awaiting_approval' | 'approved' | 'rejected' | 'mail_drafted';

export interface Company {
  id: string;
  name: string;
  nipHash: string | null;
  createdAt: string;
}

export interface Contact {
  id: string;
  companyId: string;
  /** Podmiot danych (RODO): wniosek o usuniecie kasuje kontakt, zgody i oferty. */
  subjectId: string;
  /** Referencja do zaszyfrowanych danych w pii_vault; tresci tu nie ma. */
  piiRef: string;
  createdAt: string;
}

export interface ConsentEntry {
  contactId: string;
  purpose: ConsentPurpose;
  granted: boolean;
  at: string;
}

export interface Deal {
  id: string;
  companyId: string;
  contactId: string;
  stage: DealStage;
  idempotencyKey: string;
  createdAt: string;
}

export interface OfferDraft {
  id: string;
  dealId: string;
  body: string;
  status: OfferStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
}

/** Odbiorca kampanii: tylko identyfikatory (bez danych osobowych). */
export interface ContactRef {
  contactId: string;
  companyId: string;
}

export type CrmActor = { kind: 'human'; id: string } | { kind: 'agent'; id: string };
