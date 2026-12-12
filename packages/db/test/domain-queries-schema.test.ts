import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const FILE = '0080_domain_queries.sql';

describe('migracja 0080_domain_queries (strukturalnie)', () => {
  const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8');

  it('plik istnieje, numer unikalny', () => {
    const files = listMigrationFiles();
    expect(files).toContain(FILE);
    const nums = files.map((f) => f.slice(0, 4));
    expect(new Set(nums).size).toBe(nums.length);
  });

  it('zapytania tylko do odczytu, idempotentne, bez zatwierdzania (CHECK)', () => {
    expect(sql()).toMatch(/read_only\s+boolean NOT NULL DEFAULT true CHECK \(read_only\)/);
    expect(sql()).toMatch(/idempotent\s+boolean NOT NULL DEFAULT true CHECK \(idempotent\)/);
    expect(sql()).toMatch(/CHECK \(NOT requires_approval\)/);
  });

  it('aplikacja ma tylko SELECT, katalog zawiera 5 zapytan P2P', () => {
    expect(sql()).toMatch(/GRANT SELECT ON domain_queries TO app_rw;/);
    expect(sql()).not.toMatch(/GRANT (INSERT|UPDATE|DELETE)/);
    for (const n of ['get_invoice', 'list_open_invoices', 'get_match', 'get_vendor_check', 'get_payment_draft']) {
      expect(sql()).toContain(`'${n}'`);
    }
  });

  it('brak em-dash', () => {
    expect(sql()).not.toMatch(/\u2014/);
  });
});
