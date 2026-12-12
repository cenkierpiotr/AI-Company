import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');

describe('migracje 0300-0301 ryzyka (W50)', () => {
  it('istnieja', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(['0300_risk_register.sql', '0301_risk_links.sql']));
  });
  it('rejestr: skale 1-5, ocena wyliczana, unikalnosc, brak DELETE', () => {
    const s = read('0300_risk_register.sql');
    expect(s).toMatch(/likelihood\s+smallint CHECK \(likelihood BETWEEN 1 AND 5\)/);
    expect(s).toMatch(/GENERATED ALWAYS AS \(likelihood \* impact\) STORED/);
    expect(s).toMatch(/UNIQUE INDEX risk_register_owner_category_title_uq/);
    expect(s).toMatch(/max_score smallint NOT NULL CHECK \(max_score BETWEEN 1 AND 25\)/);
    expect(s).not.toMatch(/GRANT[^;]*DELETE/);
  });
  it('powiazania: klucz zlozony, tylko dopisywanie', () => {
    const s = read('0301_risk_links.sql');
    expect(s).toMatch(/PRIMARY KEY \(risk_id, kind, ref_id\)/);
    expect(s).not.toMatch(/GRANT[^;]*(UPDATE|DELETE)/);
  });
  it('kolumny tekstowe na allowliscie', () => {
    for (const c of ['risk_register.title', 'risk_register.category', 'risk_register.status', 'risk_register.treatment', 'risk_appetite.category', 'risk_links.kind']) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});
