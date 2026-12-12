import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny migracji 0003_privacy.sql; behawioralny: pii-vault.int.test.ts.
describe('0003_privacy.sql (struktura)', () => {
  const file = '0003_privacy.sql';
  const sql = (): string => readFileSync(join(DEFAULT_DIR, file), 'utf8');

  it('istnieje i jest po 0002 w kolejności migracji', () => {
    const files = listMigrationFiles();
    expect(files).toContain(file);
    expect(files.indexOf(file)).toBe(files.indexOf('0002_org.sql') + 1);
  });

  it('tworzy rejestr podmiotów, klucze, vault i shred_log', () => {
    for (const t of ['data_subjects', 'subject_keys', 'pii_vault', 'shred_log']) {
      expect(sql()).toMatch(new RegExp(`CREATE TABLE ${t}\\b`));
    }
  });

  it('wrapped_key jest bytea NULL, a ciphertext bytea', () => {
    expect(sql()).toMatch(/wrapped_key\s+bytea[,\s]/);
    expect(sql()).not.toMatch(/wrapped_key\s+bytea\s+NOT NULL/);
    expect(sql()).toMatch(/ciphertext\s+bytea\s+NOT NULL/);
  });

  it('dodaje FK people.display_name_ref do pii_vault', () => {
    expect(sql()).toMatch(/ALTER TABLE people[\s\S]*FOREIGN KEY \(display_name_ref\) REFERENCES pii_vault/);
  });
});
