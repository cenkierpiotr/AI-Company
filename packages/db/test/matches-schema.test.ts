import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const FILE = '0070_matches.sql';

describe('migracja 0070_matches (strukturalnie)', () => {
  const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8');

  it('plik istnieje, numer unikalny', () => {
    const files = listMigrationFiles();
    expect(files).toContain(FILE);
    const nums = files.map((f) => f.slice(0, 4));
    expect(new Set(nums).size).toBe(nums.length);
  });

  it('result ograniczony do ok, mismatch, missing_doc; missing_doc wymaga listy brakow', () => {
    expect(sql()).toMatch(/result IN \('ok', 'mismatch', 'missing_doc'\)/);
    expect(sql()).toMatch(/\(result = 'missing_doc'\) = \(jsonb_array_length\(missing_docs\) > 0\)/);
  });

  it('niezmienny poza meta (wyjasnienie LLM nie dotyka result)', () => {
    expect(sql()).toMatch(/GRANT SELECT, INSERT ON matches/);
    expect(sql()).toMatch(/GRANT UPDATE \(meta\) ON matches/);
    expect(sql()).not.toMatch(/GRANT UPDATE ON/);
  });

  it('brak em-dash', () => {
    expect(sql()).not.toMatch(/—/);
  });
});
