import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny (bez Postgresa): kształt migracji 0001_core.sql.
// Zachowanie na bazie sprawdza core-schema.int.test.ts.
function sql(): string {
  return readFileSync(join(DEFAULT_DIR, '0001_core.sql'), 'utf8');
}

describe('0001_core.sql (struktura)', () => {
  it('plik istnieje i następuje zaraz po 0000', () => {
    const files = listMigrationFiles();
    expect(files[0]).toBe('0000_init.sql');
    expect(files[1]).toBe('0001_core.sql');
  });

  it.each([
    'instance_settings',
    'process_definitions',
    'process_instances',
    'tasks',
    'outbox',
    'idempotency_keys',
    'timers',
  ])('tworzy tabelę %s', (t) => {
    expect(sql()).toMatch(new RegExp(`CREATE TABLE ${t}\\b`));
  });

  it('nie tworzy knowledge_docs (to zadanie M5)', () => {
    expect(sql()).not.toMatch(/knowledge_docs/);
  });

  it('ma ograniczenia: autonomia L1, UNIQUE(name,version), UNIQUE(scope,key)', () => {
    const s = sql();
    expect(s).toMatch(/default_autonomy/);
    expect(s).toMatch(/UNIQUE\s*\(name,\s*version\)/);
    expect(s).toMatch(/UNIQUE\s*\(scope,\s*key\)/);
  });

  it('outbox ma indeks częściowy WHERE published_at IS NULL', () => {
    expect(sql()).toMatch(/ON outbox[^;]*WHERE published_at IS NULL/s);
  });

  it('nie zawiera em-dash ani sekretów', () => {
    expect(sql()).not.toContain('—');
    expect(sql()).not.toMatch(/password\s+'/i);
  });
});
