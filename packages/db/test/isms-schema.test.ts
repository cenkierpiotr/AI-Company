import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');
const FILES = ['0340_isms_assets.sql', '0341_isms_soa.sql', '0342_isms_continuity.sql'];

describe('migracje 0340-0342 ISMS (W51)', () => {
  it('istnieja', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(FILES));
  });
  it('SoA: akceptacja wymaga accepted_by, jedna otwarta wersja, wpis stosowany albo wylaczony z powodem', () => {
    const s = read('0341_isms_soa.sql');
    expect(s).toMatch(/CHECK \(\(status = 'accepted'\) = \(accepted_by IS NOT NULL\)\)/);
    expect(s).toMatch(/UNIQUE INDEX isms_soa_open_uq/);
    expect(s).toMatch(/NOT applicable AND implementation IS NULL AND exclusion_reason IS NOT NULL/);
  });
  it('testy planow: wynik ma wykonawce, unikalnosc (plan, dzien), brak DELETE', () => {
    const s = read('0342_isms_continuity.sql');
    expect(s).toMatch(/\(status IN \('passed', 'failed'\)\) = \(executed_by IS NOT NULL\)/);
    expect(s).toMatch(/UNIQUE \(plan_id, planned_on\)/);
    for (const f of FILES) expect(read(f)).not.toMatch(/GRANT[^;]*DELETE/);
  });
  it('kolumny tekstowe ISMS na allowliscie', () => {
    const cols = FILES.flatMap((f) => [...read(f).replace(/--.*$/gm, '').matchAll(/^\s+(\w+)\s+text\b/gm)]);
    expect(cols.length).toBe(13);
    for (const c of ['isms_assets.title', 'isms_soa_entries.control_ref', 'isms_plan_tests.status']) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});
