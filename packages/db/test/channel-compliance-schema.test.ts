import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

describe('migracja 0068_channel_compliance (OIC-T09)', () => {
  const file = () => listMigrationFiles().find((f) => f.startsWith('0068_'));
  const sql = () => readFileSync(join(DEFAULT_DIR, file()!), 'utf8');

  it('istnieje pod numerem 0068 i tworzy tabele zgodnosci', () => {
    expect(file()).toBe('0068_channel_compliance.sql');
    for (const t of [
      'channel_policies',
      'channel_optouts',
      'channel_consents',
      'channel_send_log',
      'channel_verified_domains',
      'channel_payment_confirmations',
    ]) {
      expect(sql()).toMatch(new RegExp(`CREATE TABLE ${t}`));
    }
  });

  it('odbiorca tylko przez pii_vault, okno godzin spojne, unikalne wypisania', () => {
    expect(sql()).toMatch(/recipient_ref uuid NOT NULL REFERENCES pii_vault/);
    expect(sql()).toMatch(/\(window_start_min IS NULL\) = \(window_end_min IS NULL\)/);
    expect(sql()).toMatch(/UNIQUE \(channel, recipient_ref\)/);
  });

  it('brak DELETE dla app_rw', () => {
    expect(sql()).not.toMatch(/GRANT[^;]*DELETE/);
  });
});
