import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

describe('migracja 0008_ingest (T22)', () => {
  const file = () => listMigrationFiles().find((f) => f.startsWith('0008_'));
  const sql = () => readFileSync(join(DEFAULT_DIR, file()!), 'utf8');

  it('istnieje pod numerem 0008', () => {
    expect(file()).toBe('0008_ingest.sql');
  });
  it('tworzy events_received z unikalnym idempotency_key i pii_refs uuid[]', () => {
    expect(sql()).toMatch(/CREATE TABLE events_received/);
    expect(sql()).toMatch(/UNIQUE \(idempotency_key\)/);
    expect(sql()).toMatch(/pii_refs uuid\[\] NOT NULL/);
    expect(sql()).toMatch(/envelope jsonb NOT NULL/);
  });
  it('ogranicza taint i causation_depth oraz zakłada indeksy', () => {
    expect(sql()).toMatch(/CHECK \(taint IN \('trusted', 'internal', 'untrusted'\)\)/);
    expect(sql()).toMatch(/causation_depth <= 5/);
    expect(sql()).toMatch(/CREATE INDEX events_received_received_at_idx/);
  });
  it('nadaje app_rw tylko SELECT i INSERT (dziennik jest niezmienny)', () => {
    expect(sql()).toMatch(/GRANT SELECT, INSERT ON events_received TO app_rw/);
  });
});
