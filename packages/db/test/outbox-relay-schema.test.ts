import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

describe('migracja 0009_outbox_relay (T12)', () => {
  const file = () => listMigrationFiles().find((f) => f.startsWith('0009_'));
  it('istnieje pod numerem 0009', () => {
    expect(file()).toBe('0009_outbox_relay.sql');
  });
  it('dodaje next_attempt_at, dead_at, last_error (jsonb) oraz indeks częściowy dla relaya', () => {
    const sql = readFileSync(join(DEFAULT_DIR, file()!), 'utf8');
    expect(sql).toMatch(/ADD COLUMN next_attempt_at timestamptz NOT NULL/);
    expect(sql).toMatch(/ADD COLUMN dead_at timestamptz/);
    expect(sql).toMatch(/ADD COLUMN last_error jsonb/);
    expect(sql).toMatch(/ON outbox[^;]*WHERE published_at IS NULL AND dead_at IS NULL/s);
  });
});
