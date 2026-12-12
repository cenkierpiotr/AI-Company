import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');
const FILES = ['0370_procurement_requisitions.sql', '0371_procurement_orders.sql', '0372_procurement_suppliers_contracts.sql'];

describe('migracje 0370-0372 zakupy (W52)', () => {
  it('istnieja w przydzielonym zakresie 0370-0399', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(FILES));
  });
  it('idempotencja: unikalne ref, jeden RFQ i jedno zamowienie na zapotrzebowanie, ocena na (dostawca, okres)', () => {
    expect(read(FILES[0]!)).toMatch(/requisition_id uuid NOT NULL UNIQUE/);
    expect(read(FILES[1]!)).toMatch(/requisition_id uuid NOT NULL UNIQUE/);
    expect(read(FILES[1]!)).toMatch(/po_ref\s+text NOT NULL UNIQUE/);
    expect(read(FILES[2]!)).toMatch(/PRIMARY KEY \(supplier_ref, period\)/);
  });
  it('nie zatwierdzasz wlasnego zapotrzebowania, podpis i wysylka wymagaja czlowieka, bez DELETE', () => {
    expect(read(FILES[0]!)).toMatch(/decided_by <> requested_by/);
    expect(read(FILES[1]!)).toMatch(/\(status = 'draft'\) = \(decided_by IS NULL\)/);
    expect(read(FILES[2]!)).toMatch(/signed_by IS NOT NULL/);
    expect(FILES.map(read).join('\n')).not.toMatch(/GRANT[^;]*DELETE/);
  });
  it('kolumny tekstowe na allowliscie', () => {
    const cols = FILES.flatMap((f) => [...read(f).replace(/--.*$/gm, '').matchAll(/CREATE TABLE (\w+)\s*\(([\s\S]*?)\n\);/g)].flatMap((m) => m[2]!.split('\n').map((l) => l.match(/^\s+(\w+)\s+text\b/)?.[1]).filter(Boolean).map((c) => `${m[1]}.${c}`)));
    expect(cols.length).toBe(15);
    for (const c of cols) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});
