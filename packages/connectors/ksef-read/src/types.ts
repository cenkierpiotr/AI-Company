/** Pieniadze zawsze w groszach (liczba calkowita), nigdy float. */
export type InvoiceKind = 'VAT' | 'KOR' | 'ZAL' | 'ROZ' | 'UPR' | 'KOR_ZAL' | 'KOR_ROZ';

export interface Party {
  /** NIP bez kresek; null dla nabywcy bez NIP (np. konsument, UE). */
  nip: string | null;
  name: string;
}

export interface VatBucket {
  /** Stawka jako tekst z FA(3): "23", "8", "5", "0", "zw", "np". */
  rate: string;
  netMinor: number;
  vatMinor: number;
}

export interface InvoiceLine {
  no: number;
  name: string;
  quantity: string | null;
  unitNetMinor: number | null;
  netMinor: number;
  rate: string;
}

export interface CorrectionRef {
  correctedNumber: string;
  correctedIssueDate: string;
  correctedKsefNumber: string | null;
}

export interface ParsedInvoice {
  /** Numer KSeF (z listy metadanych lub z nazwy pliku), jesli znany. */
  ksefNumber: string | null;
  kind: InvoiceKind;
  number: string;
  issueDate: string;
  saleDate: string | null;
  currency: string;
  seller: Party;
  buyer: Party;
  vat: VatBucket[];
  netMinor: number;
  vatMinor: number;
  grossMinor: number;
  lines: InvoiceLine[];
  /** Rachunki do platnosci (NRB bez spacji); weryfikacja z lista dozwolonych jest poza parserem. */
  bankAccounts: string[];
  dueDates: string[];
  correction: CorrectionRef | null;
}

export interface InvoiceMetadata {
  ksefNumber: string;
  invoiceNumber: string;
  issueDate: string;
  sellerNip: string;
  grossMinor: number;
  currency: string;
}

export interface InvoiceQuery {
  /** Zakres dat wystawienia, YYYY-MM-DD wlacznie. */
  from: string;
  to: string;
  /** Faktury, w ktorych firma jest nabywca (kosztowe). */
  subject?: 'buyer';
  pageSize?: number;
}

/** Port zrodla faktur (ADR-0011): dwa adaptery, ksef-api i ksef-xml-file. */
export interface InvoiceSource {
  readonly name: string;
  list(query: InvoiceQuery): Promise<InvoiceMetadata[]>;
  fetchXml(ksefNumber: string): Promise<string>;
}
