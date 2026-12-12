import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');
const FILES = ['0322_strategy.sql', '0323_strategy_kpi.sql', '0324_board.sql', '0325_board_meetings.sql', '0326_payroll.sql', '0327_payroll_runs.sql'];

describe('migracje 0322-0327 strategia, zarzad, place (W50)', () => {
  it('istnieja i mieszcza sie w zakresie 0322-0339', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(FILES));
    for (const f of FILES) expect(Number(f.slice(0, 4))).toBeGreaterThanOrEqual(322);
  });
  it('zadna z nich nie nadaje DELETE poza retencja czasu pracy, ani nie przechowuje nazwisk', () => {
    for (const f of FILES) {
      const s = read(f);
      const del = [...s.matchAll(/GRANT[^;]*DELETE[^;]*;/g)].map((m) => m[0]);
      expect(del.every((g) => /ON payroll_timesheets TO app_rw/.test(g))).toBe(true);
      expect(s).not.toMatch(/\b(first_name|last_name|surname|pesel|email|iban|address)\b/i);
    }
  });
  it('zatwierdzenie i podpis wymagaja osoby i czasu (CHECK)', () => {
    expect(read('0324_board.sql')).toMatch(/CHECK \(\(status = 'signed'\) = \(signed_by IS NOT NULL AND signed_at IS NOT NULL\)\)/);
    expect(read('0325_board_meetings.sql')).toMatch(/CHECK \(\(status = 'signed'\) = \(signed_by IS NOT NULL AND signed_at IS NOT NULL\)\)/);
    expect(read('0327_payroll_runs.sql').match(/CHECK \(\(status = 'approved'\) = \(approved_by IS NOT NULL AND approved_at IS NOT NULL\)\)/g)).toHaveLength(2);
  });
  it('dane placowe maja retencje RODO', () => {
    expect(read('0326_payroll.sql')).toMatch(/retention_until\s+date NOT NULL/);
    expect(read('0327_payroll_runs.sql')).toMatch(/retention_until\s+date NOT NULL/);
  });
  it('kolumny tekstowe nowych tabel sa na allowliscie (dokladnie 26)', () => {
    const cols = new Set<string>();
    for (const f of FILES) for (const t of read(f).matchAll(/CREATE TABLE (\w+)\s*\(([\s\S]*?)\n\);/g)) for (const line of t[2]!.split('\n')) {
      const c = line.match(/^\s+(\w+)\s+text\b/);
      if (c) cols.add(`${t[1]}.${c[1]}`);
    }
    expect(cols.size).toBe(26);
    for (const c of cols) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});
