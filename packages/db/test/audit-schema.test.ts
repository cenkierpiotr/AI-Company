import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny migracji 0004_audit.sql; behawioralny: apps/core/test/audit/*.int.test.ts.
describe('0004_audit.sql (struktura)', () => {
  const file = '0004_audit.sql';
  const sql = (): string => readFileSync(join(DEFAULT_DIR, file), 'utf8');

  it('istnieje i leży między 0003 a 0005', () => {
    const files = listMigrationFiles();
    expect(files.indexOf(file)).toBe(files.indexOf('0003_privacy.sql') + 1);
    expect(files.indexOf(file)).toBe(files.indexOf('0005_safety.sql') - 1);
  });
  it('nie tworzy ponownie shred_log (należy do 0003)', () => {
    expect(sql()).not.toMatch(/CREATE TABLE shred_log/);
  });
  it('tworzy audit_log i audit_head z wierszem początkowym', () => {
    expect(sql()).toMatch(/CREATE TABLE audit_log\b/);
    expect(sql()).toMatch(/CREATE TABLE audit_head\b/);
    expect(sql()).toMatch(/INSERT INTO audit_head/);
    for (const c of ['prev_hash', 'entry_hash', 'actor', 'action', 'meta', 'pii_ref', 'payload_hash', 'ts']) {
      expect(sql()).toMatch(new RegExp(`\\b${c}\\b`));
    }
  });
  it('blokuje UPDATE, DELETE i TRUNCATE triggerami oraz odbiera uprawnienia', () => {
    expect(sql()).toMatch(/BEFORE UPDATE OR DELETE ON audit_log/);
    expect(sql()).toMatch(/BEFORE TRUNCATE ON audit_log/);
    expect(sql()).toMatch(/REVOKE[\s\S]*UPDATE[\s\S]*DELETE[\s\S]*TRUNCATE[\s\S]*ON audit_log/);
  });
  it('actor jest uuid, meta jsonb, bez kolumn z jawnym PII', () => {
    expect(sql()).toMatch(/actor\s+uuid\s+NOT NULL/);
    expect(sql()).toMatch(/meta\s+jsonb\s+NOT NULL/);
    expect(sql()).toMatch(/pii_ref\s+uuid/);
  });
});
