import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny migracji 0100_web_auth.sql (bez Postgresa).
describe('0100_web_auth.sql (struktura)', () => {
  const file = '0100_web_auth.sql';
  const sql = (): string => readFileSync(join(DEFAULT_DIR, file), 'utf8');

  it('plik istnieje i jest po migracjach M0', () => {
    const files = listMigrationFiles();
    expect(files).toContain(file);
    expect(files.indexOf(file)).toBeGreaterThan(files.indexOf('0009_outbox_relay.sql'));
  });

  it('dodaje hasło (hash) i podmiot OIDC do user_accounts', () => {
    expect(sql()).toMatch(/ALTER TABLE user_accounts[\s\S]*password_hash\s+text/);
    expect(sql()).toMatch(/oidc_subject\s+text/);
  });

  it('tworzy user_sessions z hashem tokenu, bez IP i bez jawnego tokenu', () => {
    expect(sql()).toMatch(/CREATE TABLE user_sessions\b/);
    expect(sql()).toMatch(/token_hash\s+bytea\s+NOT NULL\s+UNIQUE/);
    expect(sql()).toMatch(/account_id\s+uuid\s+NOT NULL\s+REFERENCES user_accounts/);
    expect(sql()).toMatch(/revoked_at/);
    expect(sql()).not.toMatch(/\bip\b|ip_addr|user_agent/i);
  });
});
