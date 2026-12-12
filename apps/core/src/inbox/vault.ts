import { randomUUID } from 'node:crypto';

// Zapis treści z PII (edytowany szkic, uzasadnienie) do pii_vault; zwraca UUID wiersza.
// PiiVaultRepo z @acos/db spełnia ten interfejs po opakowaniu (subjectId = id osoby zatwierdzającej).
export interface ContentVault {
  write(subjectId: string, field: string, value: string): Promise<{ id: string }>;
}

export class InMemoryContentVault implements ContentVault {
  private readonly data = new Map<string, string>();

  async write(_subjectId: string, _field: string, value: string): Promise<{ id: string }> {
    const id = randomUUID();
    this.data.set(id, value);
    return { id };
  }

  read(id: string): string {
    const v = this.data.get(id);
    if (v === undefined) throw new Error('Brak rekordu w vaultcie.');
    return v;
  }
}
