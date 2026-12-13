// Odczyt danych ERP (K10): kontrahenci, towary, salda. Tylko odczyt (tryb `read`); zadnych zapisow do ERP.
// Dane z ERP sa nieufne (taint: 'untrusted'): nazwy i opisy pochodza od osob trzecich i nie moga trafic do promptu agenta bez guardrails.

/** Kontrahent. NIP tylko jako skrot SHA-256 (NIP jednoosobowej dzialalnosci to PII). */
export interface ErpContractor {
  externalId: string;
  name: string;
  nipHash: string | null;
  country: string | null;
  email: string | null;
  taint: 'untrusted';
}

/** Towar lub usluga. Kwoty w groszach, ilosc jako ciag dziesietny. */
export interface ErpProduct {
  externalId: string;
  sku: string;
  name: string;
  unit: string;
  priceNetMinor: number | null;
  currency: string;
  stockQty: string | null;
  active: boolean;
  taint: 'untrusted';
}

/** Saldo rozrachunkow kontrahenta na dzien `asOf`: naleznosci z niezaplaconych faktur sprzedazy. */
export interface ErpBalance {
  contractorKey: string;
  contractorName: string;
  nipHash: string | null;
  currency: string;
  /** Suma pozostalych do zaplaty (brutto - zaplacone), w groszach. */
  openMinor: number;
  /** Czesc przeterminowana na dzien `asOf`. */
  overdueMinor: number;
  openDocuments: number;
  asOf: string;
  taint: 'untrusted';
}

export interface ErpPage<T> {
  items: T[];
  /** Numer kolejnej strony (od 1) albo null, gdy to ostatnia strona. */
  nextPage: number | null;
}

/** Port odczytu. `page` liczone od 1. `balances` zbiera wszystkie strony (limit MAX_PAGES). */
export interface ErpReadPort {
  readonly name: string;
  contractors(page: number): Promise<ErpPage<ErpContractor>>;
  products(page: number): Promise<ErpPage<ErpProduct>>;
  balances(asOf: string): Promise<ErpBalance[]>;
  /** Rekordy pominiete z powodu bledow danych (nie przerywaja listowania). */
  drainSkipped(): { kind: 'contractor' | 'product' | 'balance'; externalId?: string; message: string }[];
}

export const ERP_READ_PAGE_SIZE = 100;
