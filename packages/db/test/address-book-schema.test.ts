import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const sql = (): string => {
  const f = listMigrationFiles().find((x) => x.startsWith('0063_'));
  expect(f, 'brak migracji 0063').toBeDefined();
  return readFileSync(join(DEFAULT_DIR, f!), 'utf8');
};

describe('migracja 0063_address_book (OIC-T04)', () => {
  it('istnieje', () => {
    expect(listMigrationFiles()).toContain('0063_address_book.sql');
  });
  it('PII wylacznie jako referencje do pii_vault', () => {
    const s = sql();
    expect(s).toMatch(/CREATE TABLE address_book_contacts/);
    for (const c of ['first_name_ref', 'last_name_ref']) {
      expect(s).toMatch(new RegExp(`${c}\\s+uuid NOT NULL REFERENCES pii_vault \\(id\\)`));
    }
    expect(s).toMatch(/email_ref\s+uuid REFERENCES pii_vault \(id\)/);
    expect(s).toMatch(/phone_ref\s+uuid REFERENCES pii_vault \(id\)/);
    expect(s).not.toMatch(/\b(first_name|last_name|email|phone)\s+text/);
  });
  it('ograniczenia: rodzaj, min_role, agent wymaga agent_id, brak DELETE', () => {
    const s = sql();
    expect(s).toMatch(/min_role/);
    expect(s).toMatch(/kind <> 'agent' OR agent_id IS NOT NULL/);
    expect(s).toMatch(/REVOKE DELETE/);
  });
});

describe('migracja 0121_address_book_channels (kanaly, profil, styl)', () => {
  const f = '0121_address_book_channels.sql';
  it('istnieje i dodaje kolumny z ograniczeniami', () => {
    expect(listMigrationFiles()).toContain(f);
    const s = readFileSync(join(DEFAULT_DIR, f), 'utf8');
    for (const col of ['channels', 'preferred_channel', 'personality_profile', 'communication_style']) expect(s).toContain(col);
    expect(s).toMatch(/kind = 'agent' OR/);
    expect(s).toMatch(/preferred_channel = ANY \(channels\)/);
  });
});

describe('migracja 0122_address_book_channels_registry (kanaly z rejestru T08)', () => {
  const f = '0122_address_book_channels_registry.sql';
  it('zdejmuje stala liste i wymusza tylko ksztalt kodu', () => {
    expect(listMigrationFiles()).toContain(f);
    const s = readFileSync(join(DEFAULT_DIR, f), 'utf8');
    expect(s).toMatch(/DROP CONSTRAINT IF EXISTS address_book_contacts_channels_check/);
    expect(s).toMatch(/DROP CONSTRAINT IF EXISTS address_book_contacts_preferred_channel_check/);
    expect(s).not.toMatch(/'sms'/);
    expect(s).toContain('address_book_channels_code_shape');
  });
});

describe('migracja 0125_canvas_eval_feedback (M4-T07)', () => {
  const f = '0125_canvas_eval_feedback.sql';
  const s = (): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');
  it('istnieje; tresc canvas tylko jako content_ref do pii_vault; wersjonowanie i bramka promptow', () => {
    expect(listMigrationFiles()).toContain(f);
    expect(s()).toMatch(/content_ref\s+uuid NOT NULL REFERENCES pii_vault \(id\)/);
    expect(s()).toMatch(/version\s+integer NOT NULL DEFAULT 1/);
    expect(s()).toMatch(/prompt_changes_active_gate/);
    expect(s()).not.toMatch(/\b(fields|body|content)\s+(text|jsonb)/);
  });
});

describe('migracja 0126_blobs (M5-T01)', () => {
  const f = '0126_blobs.sql';
  const s = (): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');
  it('istnieje; rejestr blobow z suma SHA-256, retencja i legal hold bez tresci plikow', () => {
    expect(listMigrationFiles()).toContain(f);
    expect(s()).toMatch(/sha256\s+text NOT NULL CHECK/);
    expect(s()).toMatch(/legal_hold\s+boolean NOT NULL DEFAULT false/);
    expect(s()).toMatch(/shredded\s+boolean NOT NULL DEFAULT false/);
    expect(s()).not.toMatch(/\b(content|body|bytes)\s+(text|bytea)/);
  });
  it('usuniecie wiersza blokuje trigger przy legal hold i przed retention_until', () => {
    expect(s()).toMatch(/CREATE TRIGGER blobs_delete_guard_row BEFORE DELETE ON blobs/);
    expect(s()).toMatch(/RETENTION_LOCKED/);
  });
  it('aplikacja moze aktualizowac tylko legal_hold i shredded', () => {
    expect(s()).toMatch(/GRANT UPDATE \(legal_hold, shredded\) ON blobs TO app_rw/);
  });
});
