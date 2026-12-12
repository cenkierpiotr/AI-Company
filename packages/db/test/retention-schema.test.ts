import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const FILE = '0033_retention.sql';

describe('migracja 0033_retention (strukturalnie)', () => {
  const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8');

  it('plik istnieje, numer unikalny', () => {
    const files = listMigrationFiles();
    expect(files).toContain(FILE);
    const nums = files.map((f) => f.slice(0, 4));
    expect(new Set(nums).size).toBe(nums.length);
  });

  it('retention_policies wymusza minimum 6 miesiecy na poziomie bazy', () => {
    expect(sql()).toMatch(/CREATE TABLE retention_policies/);
    expect(sql()).toMatch(/min_months\s+integer NOT NULL DEFAULT 6 CHECK \(min_months >= 6\)/);
    expect(sql()).toMatch(/CHECK \(months >= min_months\)/);
  });

  it('nie tworzy tabel incidents ani statutory_deadlines (sa w 0016)', () => {
    expect(sql()).not.toMatch(/CREATE TABLE (incidents|statutory_deadlines)/);
  });

  it('brak em-dash', () => {
    expect(sql()).not.toMatch(/—/);
  });
});
