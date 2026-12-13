/** Wspolny model wyciagu bankowego (K3). Kwoty w jednostkach minor (grosze), znak: kredyt +, debet -. */
export interface StatementEntry {
  bookingDate: string; // YYYY-MM-DD
  valueDate: string; // YYYY-MM-DD
  /** Kredyt (wplyw) dodatni, debet (wydatek) ujemny. */
  amountMinor: bigint;
  currency: string;
  direction: 'credit' | 'debit';
  counterparty: string;
  counterpartyIban?: string;
  title: string;
  endToEndId?: string;
  /** Stabilny klucz deduplikacji (hash konta, dat, kwoty, referencji i tytulu). */
  dedupKey: string;
}

export interface BankStatement {
  format: 'mt940' | 'camt053' | 'elixir0';
  account: string; // IBAN lub NRB
  currency: string;
  opening: { amountMinor: bigint; date: string } | null;
  closing: { amountMinor: bigint; date: string } | null;
  entries: StatementEntry[];
  /** Tresc pochodzi z zewnatrz (tytuly, nazwy): nie wolno jej wkladac do promptu bez guardrails. */
  taint: 'untrusted';
}

export class StatementParseError extends Error {
  constructor(message: string, readonly line?: number) {
    super(line ? `${message} (linia ${line})` : message);
    this.name = 'StatementParseError';
  }
}
