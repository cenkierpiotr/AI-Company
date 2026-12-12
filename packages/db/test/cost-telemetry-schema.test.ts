import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const FILE = '0046_cost_telemetry.sql';

describe('migracja 0046_cost_telemetry (strukturalnie)', () => {
  const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8');

  it('plik istnieje, numer unikalny', () => {
    const files = listMigrationFiles();
    expect(files).toContain(FILE);
    const nums = files.map((f) => f.slice(0, 4));
    expect(new Set(nums).size).toBe(nums.length);
  });

  it('person i invoice_ref tylko jako kody, koniec po poczatku', () => {
    expect(sql()).toMatch(/person\s+text NOT NULL CHECK \(person ~/);
    expect(sql()).toMatch(/invoice_ref\s+text NOT NULL CHECK/);
    expect(sql()).toMatch(/finished_at > started_at/);
  });

  it('process_metrics bez kolumny osoby, jedna pozycja na fakture', () => {
    expect(sql()).toMatch(/invoice_id\s+uuid NOT NULL UNIQUE/);
    const pm = /CREATE TABLE process_metrics \(([\s\S]*?)\);/.exec(sql())?.[1] ?? '';
    expect(pm).not.toMatch(/person|approver/);
  });

  it('brak em-dash', () => {
    expect(sql()).not.toMatch(/—/);
  });
});
