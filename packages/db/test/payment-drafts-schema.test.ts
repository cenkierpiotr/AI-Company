import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');

describe('migracja 0071_payment_drafts (strukturalnie)', () => {
  const sql = (): string => read('0071_payment_drafts.sql');

  it('plik istnieje, numer unikalny', () => {
    const files = listMigrationFiles();
    expect(files).toContain('0071_payment_drafts.sql');
    const nums = files.map((f) => f.slice(0, 4));
    expect(new Set(nums).size).toBe(nums.length);
  });

  it('jeden aktywny szkic na fakture i unikalny klucz idempotencji wsrod nieanulowanych', () => {
    expect(sql()).toMatch(/UNIQUE INDEX payment_drafts_active_invoice_uq ON payment_drafts \(invoice_id\) WHERE status <> 'cancelled'/);
    expect(sql()).toMatch(/UNIQUE INDEX payment_drafts_active_idem_uq ON payment_drafts \(idempotency_key\) WHERE status <> 'cancelled'/);
  });

  it('status tylko draft/cancelled, MPP wymaga VAT i rachunku VAT, kwoty sie sumuja', () => {
    expect(sql()).toMatch(/status IN \('draft', 'cancelled'\)/);
    expect(sql()).toMatch(/\(variant = 'mpp'\) = \(vat_minor IS NOT NULL AND vat_iban_hash IS NOT NULL\)/);
    expect(sql()).toMatch(/amount_minor \+ COALESCE\(vat_minor, 0\) = gross_minor/);
  });

  it('IBAN tylko jako hash i referencja, bez kolumny z jawnym numerem', () => {
    expect(sql()).not.toMatch(/\biban\s+text/);
    expect(sql()).toMatch(/iban_hash/);
  });

  it('zmienialne jedynie pola anulowania; brak DELETE', () => {
    expect(sql()).toMatch(/GRANT SELECT, INSERT ON payment_drafts/);
    expect(sql()).toMatch(/GRANT UPDATE \(status, compensated_by, cancelled_at, cancel_reason_code\) ON payment_drafts/);
    expect(sql()).not.toMatch(/GRANT[^;]*DELETE/);
  });

  it('brak em-dash', () => {
    expect(sql()).not.toMatch(/—/);
  });
});

describe('migracja 0072_field_edits (strukturalnie)', () => {
  const sql = (): string => read('0072_field_edits.sql');

  it('plik istnieje', () => {
    expect(listMigrationFiles()).toContain('0072_field_edits.sql');
  });

  it('wartosci tylko jako hashe, zmiana musi zmieniac wartosc, tylko dopisywanie', () => {
    expect(sql()).toMatch(/old_hash\s+text NOT NULL CHECK/);
    expect(sql()).toMatch(/CHECK \(old_hash <> new_hash\)/);
    expect(sql()).toMatch(/GRANT SELECT, INSERT ON field_edits/);
    expect(sql()).not.toMatch(/GRANT UPDATE|GRANT[^;]*DELETE/);
  });

  it('brak em-dash', () => {
    expect(sql()).not.toMatch(/—/);
  });
});
