// W47 Obsluga klienta: typy domenowe. Bez cen i walut; dane osobowe tylko jako skrot (nadawca) lub tresc zapieczetowana (temat, tresc).
import { intentSubject } from '@acos/contracts';

export const SUPPORT_CHANNELS = ['email', 'sms'] as const;
export type SupportChannel = (typeof SUPPORT_CHANNELS)[number];

export type TicketCategory = 'complaint' | 'return' | 'question' | 'other';
export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent';
export type TicketStatus = 'open' | 'escalated' | 'resolved';

export const EXCEPTION_KINDS = ['extended_return', 'free_replacement', 'goodwill_gesture', 'deadline_extension'] as const;
export type ExceptionKind = (typeof EXCEPTION_KINDS)[number];
export type DecisionStatus = 'pending' | 'approved' | 'rejected';

/** Typ intencji approval dla wyjatku od standardu (decyzja zawsze po stronie czlowieka). */
export const EXCEPTION_INTENT_TYPE = intentSubject('support', 'exception');
export const REPLY_INTENT_TYPE = intentSubject('support', 'reply');

export interface Ticket {
  id: string;
  externalId: string;
  channel: SupportChannel;
  /** SHA-256 nadawcy (hex); jawny adres/numer nie jest przechowywany w kolumnie tekstowej. */
  fromHash: string;
  orderRef: string | null;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  slaDueAt: string;
  escalatedReason: string | null;
  complaintRef: string | null;
  correctionDraftRef: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedBy: string | null;
  resolvedAt: string | null;
}

export interface NewTicket {
  externalId: string;
  channel: SupportChannel;
  fromHash: string;
  subject: Buffer;
  body: Buffer;
  orderRef: string | null;
  priority: TicketPriority;
  slaDueAt: string;
  createdAt: string;
}

export interface TicketPatch {
  category?: TicketCategory;
  priority?: TicketPriority;
  status?: TicketStatus;
  slaDueAt?: string;
  escalatedReason?: string | null;
  complaintRef?: string | null;
  correctionDraftRef?: string | null;
  resolvedBy?: string | null;
  resolvedAt?: string | null;
  updatedAt: string;
}

export interface SupportException {
  id: string;
  ticketId: string;
  kind: ExceptionKind;
  status: DecisionStatus;
  proposedBy: string;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
}

export interface ReplyDraft {
  id: string;
  ticketId: string;
  status: 'draft' | 'approved' | 'rejected';
  createdAt: string;
}

export interface Actor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

/** Zapieczetowanie tresci (w produkcji: szyfrowanie kluczem osoby, pii_vault); domyslnie UTF-8 tylko w testach i dev. */
export interface TextSealer {
  seal(plain: string): Buffer;
  open(sealed: Buffer): string;
}

/** Powiazanie reklamacji z magazynem i korekta. Wylacznie szkice: zadna metoda nie wykonuje korekty ani zwrotu. */
export interface ComplaintLink {
  /** Zarejestruj reklamacje powiazana z zamowieniem w logistyce; zwraca referencje. */
  registerComplaint(orderRef: string, ticketId: string): Promise<string>;
  /** Przygotuj SZKIC korekty dokumentu sprzedazy (do zatwierdzenia przez czlowieka); zwraca referencje szkicu. */
  draftCorrection(orderRef: string, ticketId: string): Promise<string>;
}

export type SupportErrorCode = 'NOT_FOUND' | 'FORBIDDEN' | 'INVALID' | 'UNKNOWN_CHANNEL' | 'ALREADY_DECIDED' | 'ALREADY_RESOLVED';

export class SupportError extends Error {
  constructor(
    readonly code: SupportErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'SupportError';
  }
}
