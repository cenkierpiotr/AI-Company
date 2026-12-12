import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

describe('0007_inbox.sql (struktura)', () => {
  const file = '0007_inbox.sql';
  const sql = (): string => readFileSync(join(DEFAULT_DIR, file), 'utf8');

  it('istnieje i jest zaraz po 0006_intents', () => {
    const files = listMigrationFiles();
    expect(files).toContain(file);
    expect(files.indexOf(file)).toBe(files.indexOf('0006_intents.sql') + 1);
  });

  it('tabela approvals ma strefy, statusy i klucz obcy do intents', () => {
    expect(sql()).toMatch(/CREATE TABLE approvals\b/);
    expect(sql()).toMatch(/zone\s+text\s+NOT NULL CHECK \(zone IN \('routine', 'attention', 'critical'\)\)/);
    expect(sql()).toMatch(/status IN \('pending', 'approved_draft', 'rejected'\)/);
    expect(sql()).toMatch(/intent_id\s+uuid\s+NOT NULL REFERENCES intents/);
    expect(sql()).toMatch(/preview\s+jsonb/);
  });

  it('status approved_draft, nigdy executed ani sent', () => {
    expect(sql()).not.toMatch(/executed|'sent'/);
  });

  it('decyzja wymaga approver_id i decided_at, pending ich nie ma', () => {
    expect(sql()).toMatch(/approvals_decision_complete/);
    expect(sql()).toMatch(/approver_id/);
    expect(sql()).toMatch(/decided_at/);
  });

  it('jedna pozycja inboxu na intencję (UNIQUE) i widok inbox_items', () => {
    expect(sql()).toMatch(/UNIQUE \(intent_id\)|intent_id\s+uuid\s+NOT NULL UNIQUE/);
    expect(sql()).toMatch(/CREATE VIEW inbox_items\b/);
  });

  it('GRANT dla app_rw na approvals i widok', () => {
    expect(sql()).toMatch(/GRANT[^;]*approvals[^;]*TO app_rw/s);
    expect(sql()).toMatch(/GRANT[^;]*inbox_items[^;]*TO app_rw/s);
  });
});
