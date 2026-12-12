import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const FILE = '0043_p2p_invoices.sql';

describe('migracja 0043_p2p_invoices (strukturalnie)', () => {
  const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8');

  it('plik istnieje, numer unikalny', () => {
    const files = listMigrationFiles();
    expect(files).toContain(FILE);
    const nums = files.map((f) => f.slice(0, 4));
    expect(new Set(nums).size).toBe(nums.length);
  });

  it('deduplikacja: ksef_number i dedup_key UNIQUE, dokument unikalny per faktura', () => {
    expect(sql()).toMatch(/ksef_number\s+text UNIQUE/);
    expect(sql()).toMatch(/dedup_key\s+text NOT NULL UNIQUE/);
    expect(sql()).toMatch(/UNIQUE \(invoice_id, sha256\)/);
  });

  it('waluta tylko PLN, NIP 10 cyfr, netto+VAT=brutto', () => {
    expect(sql()).toMatch(/currency\s+text NOT NULL DEFAULT 'PLN' CHECK \(currency = 'PLN'\)/);
    expect(sql()).toMatch(/nip\s+text UNIQUE CHECK \(nip IS NULL OR nip ~ '\^\[0-9\]\{10\}\$'\)/);
    expect(sql()).toMatch(/net_minor \+ vat_minor = gross_minor/);
  });

  it('korekty moga miec kwoty ujemne, zwykle faktury nie', () => {
    expect(sql()).toMatch(/kind = 'correction' OR gross_minor >= 0/);
    expect(sql()).toMatch(/kind <> 'correction' OR corrects_invoice_id IS NOT NULL OR status = 'needs_attention'/);
  });

  it('taint i zrodlo ograniczone CHECK', () => {
    expect(sql()).toMatch(/taint\s+text NOT NULL CHECK \(taint IN \('trusted', 'internal', 'untrusted'\)\)/);
    expect(sql()).toMatch(/source\s+text NOT NULL CHECK \(source IN \('ksef', 'file', 'imap', 'pdf'\)\)/);
  });

  it('app_rw: tylko dopisywanie, UPDATE wylacznie wskazanych kolumn faktur', () => {
    expect(sql()).toMatch(/GRANT SELECT, INSERT ON counterparties, invoices, invoice_lines, invoice_documents TO app_rw/);
    expect(sql()).toMatch(/GRANT UPDATE \([^)]+\) ON invoices TO app_rw/);
    expect(sql()).not.toMatch(/GRANT UPDATE ON/);
    expect(sql()).not.toMatch(/GRANT UPDATE \([^)]*gross_minor/);
    expect(sql()).not.toMatch(/DELETE/);
  });

  it('brak em-dash', () => {
    expect(sql()).not.toMatch(/—/);
  });
});
