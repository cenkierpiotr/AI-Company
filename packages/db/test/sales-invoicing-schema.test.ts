import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');

describe('migracje 0240-0241 faktury sprzedazowe (W48)', () => {
  it('istnieja', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(['0240_sales_invoices.sql', '0241_sales_invoice_flow.sql']));
  });
  it('faktura: zasada dwoch osob, numer tylko po zatwierdzeniu, idempotencja, jedna faktura na zamowienie', () => {
    const s = read('0240_sales_invoices.sql');
    expect(s).toMatch(/CHECK \(approved_by IS NULL OR approved_by <> created_by\)/);
    expect(s).toMatch(/CHECK \(\(status = 'approved'\) = \(number IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL\)\)/);
    expect(s).toMatch(/idempotency_key text NOT NULL UNIQUE/);
    expect(s).toMatch(/UNIQUE INDEX sales_invoices_order_uq/);
    expect(s).toMatch(/CHECK \(\(kind = 'correction'\) = \(corrects_id IS NOT NULL\)\)/);
    expect(s).not.toMatch(/GRANT[^;]*DELETE/);
  });
  it('wysylka KSeF: tylko tryby draft i sandbox, brak produkcji', () => {
    const s = read('0241_sales_invoice_flow.sql');
    expect(s).toMatch(/mode\s+text NOT NULL CHECK \(mode IN \('draft', 'sandbox'\)\)/);
    expect(s).toMatch(/CHECK \(mode = 'sandbox' OR status = 'prepared'\)/);
    expect(s).not.toMatch(/production|prod'/);
  });
  it('kolumny tekstowe na allowliscie', () => {
    for (const c of ['sales_invoices.number', 'sales_invoices.idempotency_key', 'sales_invoice_lines.description', 'sales_invoice_dispatches.mode', 'sales_invoice_dispatches.payload_sha256']) {
      expect(ALLOWED_TEXT_COLUMNS).toContain(c);
    }
  });
});
