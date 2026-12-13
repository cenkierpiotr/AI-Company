import type { BankStatement } from './types.js';

/**
 * Opcjonalny odczyt PSD2 AIS (Berlin Group NextGenPSD2 lub PolishAPI) za interfejsem.
 * Wybor agregatora/TPP zostaje decyzja uzytkownika (ADR 0031); w tym pakiecie jest tylko port i atrapa.
 */
export interface AisPort {
  listAccounts(consentRef: string): Promise<{ accountRef: string; iban: string; currency: string }[]>;
  fetchTransactions(consentRef: string, accountRef: string, range: { from: string; to: string }): Promise<BankStatement>;
}

export class FakeAisPort implements AisPort {
  calls = 0;
  constructor(private readonly statement: BankStatement) {}
  async listAccounts(): Promise<{ accountRef: string; iban: string; currency: string }[]> {
    return [{ accountRef: 'fake-1', iban: this.statement.account, currency: this.statement.currency }];
  }
  async fetchTransactions(): Promise<BankStatement> {
    this.calls++;
    return this.statement;
  }
}
