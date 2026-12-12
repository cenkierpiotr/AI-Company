import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny migracji 0002_org.sql (bez Postgresa); testy behawioralne: org-schema.int.test.ts.
describe('0002_org.sql (struktura)', () => {
  const file = '0002_org.sql';
  const sql = (): string => readFileSync(join(DEFAULT_DIR, file), 'utf8');

  it('plik istnieje i jest po 0000 w kolejności migracji', () => {
    const files = listMigrationFiles();
    expect(files).toContain(file);
    expect(files.indexOf(file)).toBeGreaterThan(files.indexOf('0000_init.sql'));
  });

  it('tworzy wszystkie tabele warstwy org', () => {
    for (const t of ['org_units', 'positions', 'people', 'user_accounts', 'agent_manifests', 'agents']) {
      expect(sql()).toMatch(new RegExp(`CREATE TABLE ${t}\\b`));
    }
  });

  it('ma funkcję i trigger forbid_agent_manager_for_human', () => {
    expect(sql()).toMatch(/CREATE (OR REPLACE )?FUNCTION forbid_agent_manager_for_human\(\)/);
    expect(sql()).toMatch(/CREATE TRIGGER \w+[\s\S]*EXECUTE FUNCTION forbid_agent_manager_for_human\(\)/);
  });

  it('display_name_ref bez FK (FK dodaje T08), role i unikalność manifestów', () => {
    expect(sql()).toMatch(/display_name_ref\s+uuid/);
    expect(sql()).not.toMatch(/display_name_ref[^,]*REFERENCES/);
    expect(sql()).toMatch(/UNIQUE \(name, version\)/);
    expect(sql()).toMatch(/'admin', 'approver', 'viewer'/);
  });

  it('nie zawiera em-dash ani sekretów', () => {
    expect(sql()).not.toContain('—');
    expect(sql()).not.toMatch(/password|secret/i);
  });
});
