import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny migracji 0520_erasure_refusals.sql (bez Postgresa).
const FILE = '0520_erasure_refusals.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8').replace(/\s+/g, ' ');

describe('migracja 0520_erasure_refusals (strukturalnie)', () => {
  it('istnieje i jest jedyna z numerem 0520', () => {
    const names = listMigrationFiles().map((f) => f.split('/').pop() ?? f);
    expect(names.filter((n) => n.startsWith('0520_'))).toEqual([FILE]);
  });

  it('tabela erasure_refusals: decyzja z CHECK, termin retencji, bez kolumn z danymi osobowymi', () => {
    const s = sql();
    expect(s).toMatch(/CREATE TABLE erasure_refusals/i);
    expect(s).toMatch(/decision text NOT NULL CHECK \(decision IN \('refused', 'partial'\)\)/i);
    expect(s).toMatch(/retained_until timestamptz NOT NULL/i);
    expect(s).toMatch(/legal_basis text NOT NULL CHECK/i);
    expect(s).not.toMatch(/\b(email|phone|pesel|name)\b/i);
  });

  // Uprawnienia app_rw (brak UPDATE/DELETE/TRUNCATE) sprawdza app-rw-privileges.int.test.ts na prawdziwym Postgresie.
});
