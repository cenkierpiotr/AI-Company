import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny migracji 0135_procedures.sql (bez Postgresa).
const FILE = '0135_procedures.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8').replace(/\s+/g, ' ');

describe('migracja 0135_procedures (strukturalnie)', () => {
  it('jest jedyna z numerem 0135', () => {
    const names = listMigrationFiles().map((f) => f.split('/').pop() ?? f);
    expect(names.filter((n) => n.startsWith('0135_'))).toEqual([FILE]);
  });

  it('tworzy obie tabele i trigger niemutowalnosci', () => {
    const s = sql();
    expect(s).toMatch(/CREATE TABLE procedures/i);
    expect(s).toMatch(/CREATE TABLE procedure_versions/i);
    expect(s).toMatch(/UNIQUE \(procedure_id, version_num\)/i);
    expect(s).toMatch(/procedure_versions_guard/i);
  });
});
