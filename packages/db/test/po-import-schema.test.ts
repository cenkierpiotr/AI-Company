import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const FILE = '0041_po_import.sql';

describe('migracja 0041_po_import (strukturalnie)', () => {
  const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8');

  it('plik istnieje, numer unikalny', () => {
    const files = listMigrationFiles();
    expect(files).toContain(FILE);
    const nums = files.map((f) => f.slice(0, 4));
    expect(new Set(nums).size).toBe(nums.length);
  });

  it('numery dokumentow sa UNIQUE (idempotencja importu)', () => {
    expect(sql()).toMatch(/po_number\s+text NOT NULL UNIQUE/);
    expect(sql()).toMatch(/gr_number\s+text NOT NULL UNIQUE/);
  });

  it('waluta tylko PLN, typ dokumentu przyjecia PZ, NIP tylko jako hash', () => {
    expect(sql()).toMatch(/currency = 'PLN'/);
    expect(sql()).toMatch(/erp_doc_type = 'PZ'/);
    expect(sql()).toMatch(/supplier_nip_hash/);
    expect(sql()).not.toMatch(/supplier_nip\s/);
  });

  it('tylko dopisywanie dla app_rw (brak UPDATE)', () => {
    expect(sql()).toMatch(/GRANT SELECT, INSERT ON import_batches/);
    expect(sql()).toMatch(/GRANT UPDATE \(rows_imported, rows_duplicate\) ON import_batches/);
    expect(sql()).not.toMatch(/GRANT UPDATE ON/);
    expect(sql()).not.toMatch(/GRANT[^;]*(purchase_orders|goods_receipts|po_lines|gr_lines)[^;]*UPDATE/);
  });

  it('brak em-dash', () => {
    expect(sql()).not.toMatch(/—/);
  });
});
