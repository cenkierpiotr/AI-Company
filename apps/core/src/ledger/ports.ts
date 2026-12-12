// W48 Task 6: porty ksiegi. Port wyciagu bankowego jest definiowany w core (jak BankDraftGateway w p2p),
// wiec core nie zalezy od pakietu konektora; konektor bank-* implementuje go strukturalnie. Tylko odczyt.

export interface BankStatementLineRaw {
  lineRef: string;
  bookedOn: string;
  /** Wplyw > 0, wyplyw < 0, w jednostkach podstawowych. */
  amountMinor: number;
  /** Tytul przelewu (moze zawierac numer rachunku: serwis go maskuje). */
  reference: string;
}

export interface BankStatementPort {
  /** Tryb pracy konektora; ksiega przyjmuje wylacznie 'draft' (odczyt, bez wykonania). */
  readonly mode: string;
  fetchStatement(statementRef: string): Promise<BankStatementLineRaw[]>;
}

/** Adapter fake: wyciagi syntetyczne wstawiane przez test/seed. */
export class FakeBankStatementPort implements BankStatementPort {
  readonly mode = 'draft';
  readonly statements = new Map<string, BankStatementLineRaw[]>();
  async fetchStatement(statementRef: string): Promise<BankStatementLineRaw[]> {
    return this.statements.get(statementRef) ?? [];
  }
}

/** Dane faktury kosztowej z P2P (po dopasowaniu 3-way), wejscie szkicu zapisu. */
export interface P2pInvoiceFact {
  invoiceId: string;
  partnerRef: string;
  docRef: string;
  netMinor: number;
  vatMinor: number;
  dueDate: string;
  bookedOn: string;
  expenseAccount: string;
}

/** Fakt sprzedazowy z modulu faktur (szkic faktury): podstawa szkicu zapisu przychodu. Kwoty w jednostkach podstawowych. */
export interface SalesInvoiceFact {
  invoiceId: string;
  buyerRef: string;
  netMinor: number;
  vatMinor: number;
  bookedOn: string;
}
