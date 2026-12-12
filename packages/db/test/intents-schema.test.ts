import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

describe('0006_intents.sql (struktura)', () => {
  const file = '0006_intents.sql';
  const sql = (): string => readFileSync(join(DEFAULT_DIR, file), 'utf8');

  it('istnieje i jest zaraz po 0005_safety', () => {
    const files = listMigrationFiles();
    expect(files).toContain(file);
    expect(files.indexOf(file)).toBe(files.indexOf('0005_safety.sql') + 1);
  });

  it('tworzy tabelę intents z kopertą jsonb', () => {
    expect(sql()).toMatch(/CREATE TABLE intents\b/);
    expect(sql()).toMatch(/envelope\s+jsonb\s+NOT NULL/);
  });

  it('status ograniczony do proposed, drafted, rejected (bez executed)', () => {
    expect(sql()).toMatch(/status IN \('proposed', 'drafted', 'rejected'\)/);
    expect(sql()).not.toMatch(/executed/);
  });

  it('decyzja wymaga decided_by i decided_at', () => {
    expect(sql()).toMatch(/decided_by/);
    expect(sql()).toMatch(/decided_at/);
  });
});
