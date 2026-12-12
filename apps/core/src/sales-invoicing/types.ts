import { intentSubject } from '@acos/contracts';
// W48 Task 7: typy faktur sprzedazowych. Kwoty to calkowite jednostki podstawowe bez waluty; daty ISO (YYYY-MM-DD).
// Nabywca to odnosnik do firmy w CRM (uuid), nie dane osobowe.

export type InvoiceKind = 'invoice' | 'correction';
export type InvoiceStatus = 'draft' | 'approved' | 'cancelled';
export const VAT_PERCENTS: readonly number[] = [0, 5, 8, 23];
/** Tryby wysylki do KSeF dostepne w tym module. Produkcji brak z zalozenia. */
export type KsefMode = 'draft' | 'sandbox';

export interface InvoiceLine {
  description: string;
  quantity: number;
  unitNetMinor: number;
  vatPercent: number;
}

export interface Invoice {
  id: string;
  kind: InvoiceKind;
  /** Nadawany dopiero przy zatwierdzeniu. */
  number: string | null;
  buyerRef: string;
  dealRef: string | null;
  orderRef: string | null;
  correctsId: string | null;
  status: InvoiceStatus;
  idempotencyKey: string;
  lines: InvoiceLine[];
  netMinor: number;
  vatMinor: number;
  grossMinor: number;
  /** Tylko korekta: roznica brutto wzgledem faktury pierwotnej (moze byc ujemna). */
  deltaMinor: number | null;
  issueDate: string;
  dueDate: string;
  createdBy: string;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
}

export interface Dispatch {
  invoiceId: string;
  mode: KsefMode;
  status: 'prepared' | 'submitted';
  ksefRef: string | null;
  payloadSha256: string;
  dispatchedBy: string;
  createdAt: string;
}

export interface ReceivableLink {
  invoiceId: string;
  receivableId: string;
  createdAt: string;
}

/** Typ intencji i pozycji inboxu dla wystawienia faktury i korekty (zawsze decyzja czlowieka). */
export const INVOICE_ISSUE_INTENT = intentSubject('sales_invoicing', 'issue');
export const INVOICE_CORRECTION_INTENT = intentSubject('sales_invoicing', 'correction');
export const INVOICE_AGENT_ID = '00000000-0000-4000-8000-000000000f48';
