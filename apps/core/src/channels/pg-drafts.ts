import { subjectIdFor } from '@acos/db';
import type { PreparedMessage } from './adapter.js';
import type { DraftContentStore } from './store.js';

// Produkcyjny magazyn tresci draftow: cala PreparedMessage (tresc, numer nie, tylko referencja odbiorcy) laduje jako
// jeden zaszyfrowany rekord pii_vault, a draft_ref w channel_dispatches to uuid tego rekordu (FK z migracji 0066,
// nowa migracja niepotrzebna: zadnej kolumny tekstowej nie przybywa). Klucz = podmiot kontaktu ksiazki adresowej,
// wiec crypto-shredding kontaktu niszczy tez jego drafty.
export interface DraftVault {
  write(subjectId: string, field: string, value: string): Promise<{ id: string }>;
  read(id: string): Promise<string>;
}

export const DRAFT_VAULT_FIELD = 'channel.draft';
// Odbiorca spoza ksiazki (nie-uuid) trafia pod staly podmiot instancji.
export const DRAFT_FALLBACK_SUBJECT = '00000000-0000-5000-8000-0000000000d1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class PiiVaultDraftStore implements DraftContentStore {
  constructor(private readonly vault: DraftVault) {}

  async put(p: PreparedMessage): Promise<string> {
    const subject = UUID.test(p.recipientRef) ? subjectIdFor('address_book', p.recipientRef) : DRAFT_FALLBACK_SUBJECT;
    const { id } = await this.vault.write(subject, DRAFT_VAULT_FIELD, JSON.stringify(p));
    return id;
  }

  // Brak rekordu, zniszczony klucz albo uszkodzona tresc = null (dispatcher blokuje z draft_missing).
  async get(ref: string): Promise<PreparedMessage | null> {
    try {
      const parsed: unknown = JSON.parse(await this.vault.read(ref));
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      const o = parsed as Record<string, unknown>;
      if (typeof o['channel'] !== 'string' || typeof o['recipientRef'] !== 'string') return null;
      return parsed as PreparedMessage;
    } catch {
      return null;
    }
  }
}
