import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny 0021_org_ext.sql (bez Postgresa); behawior: org-constraints.int.test.ts.
describe('0021_org_ext.sql (struktura)', () => {
  const file = '0021_org_ext.sql';
  const sql = (): string => readFileSync(join(DEFAULT_DIR, file), 'utf8');

  it('istnieje w kolejności migracji po 0002_org', () => {
    const files = listMigrationFiles();
    expect(files).toContain(file);
    expect(files.indexOf(file)).toBeGreaterThan(files.indexOf('0002_org.sql'));
  });

  it('nie tworzy ponownie tabel z 0002_org', () => {
    for (const t of ['org_units', 'positions', 'people', 'user_accounts']) {
      expect(sql()).not.toMatch(new RegExp(`CREATE TABLE ${t}\\b`));
    }
  });

  it('tworzy position_assignments i agent_worker_profiles', () => {
    expect(sql()).toMatch(/CREATE TABLE position_assignments\b/);
    expect(sql()).toMatch(/CREATE TABLE agent_worker_profiles\b/);
    expect(sql()).toMatch(/person_kind\s+text NOT NULL DEFAULT 'agent' CHECK \(person_kind = 'agent'\)/);
  });

  it('ma triggery odrzucające cykle (rekurencyjne CTE) dla people i org_units', () => {
    expect(sql()).toMatch(/WITH RECURSIVE/);
    expect(sql()).toMatch(/CREATE TRIGGER people_forbid_manager_cycle/);
    expect(sql()).toMatch(/CREATE TRIGGER org_units_forbid_cycle/);
  });

  it('bez em-dash i bez kolumn z danymi osobowymi', () => {
    expect(sql()).not.toContain('—');
    expect(sql()).not.toMatch(/\b(first_name|last_name|email|pesel|phone|full_name)\b/i);
  });
});
