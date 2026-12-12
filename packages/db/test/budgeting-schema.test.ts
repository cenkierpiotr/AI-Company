import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');

describe('migracje 0320-0321 budzetowanie (W50)', () => {
  it('istnieja', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(['0320_budgeting.sql', '0321_budgeting_actuals.sql']));
  });
  it('unikalnosc (rok, centrum) i kod centrum, zatwierdzenie wymaga osoby i czasu', () => {
    const s = read('0320_budgeting.sql');
    expect(s).toMatch(/UNIQUE \(fiscal_year, cost_center_id\)/);
    expect(s).toMatch(/code\s+text NOT NULL UNIQUE/);
    expect(s).toMatch(/CHECK \(\(status = 'approved'\) = \(approved_by IS NOT NULL AND approved_at IS NOT NULL\)\)/);
    expect(s).not.toMatch(/GRANT[^;]*DELETE/);
  });
  it('kolumny tekstowe budzetowania na allowliscie', () => {
    const n = [...read('0320_budgeting.sql').matchAll(/^\s+(\w+)\s+text\b/gm), ...read('0321_budgeting_actuals.sql').matchAll(/^\s+(\w+)\s+text\b/gm)].length;
    expect(n).toBe(6);
    for (const c of ['budgeting_cost_centers.code', 'budgeting_cost_centers.name', 'budgeting_cost_centers.status', 'budgeting_budgets.status', 'budgeting_actuals.period', 'budgeting_variance_alerts.period']) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});
