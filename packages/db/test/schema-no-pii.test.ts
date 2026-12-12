import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

// Statyczny wariant testu: kolumny tekstowe wszystkich migracji vs lista dozwolonych.
// Wariant na żywej bazie (information_schema): schema-no-pii.int.test.ts.
function textColumnsFromMigrations(): string[] {
  const out = new Set<string>();
  for (const f of listMigrationFiles()) {
    const sql = readFileSync(join(DEFAULT_DIR, f), 'utf8').replace(/--.*$/gm, '');
    for (const m of sql.matchAll(/CREATE TABLE (\w+)\s*\(([\s\S]*?)\n\);/g)) {
      for (const line of m[2]!.split('\n')) {
        const c = line.match(/^\s+(\w+)\s+(text|varchar\(\d+\)|citext)\b/);
        if (c) out.add(`${m[1]}.${c[1]}`);
      }
    }
  }
  return [...out].sort();
}

describe('schemat bez PII w kolumnach tekstowych (statycznie)', () => {
  it('kolumny tekstowe w migracjach są dokładnie na liście dozwolonych', () => {
    // Parser statyczny nie widzi ALTER ADD COLUMN: wymagamy, by kazda znaleziona kolumna byla na liscie; rownosc sprawdza test int.
    const allowed = new Set(ALLOWED_TEXT_COLUMNS);
    expect(textColumnsFromMigrations().filter((c) => !allowed.has(c))).toEqual([]);
  });

  it('pii_vault.ciphertext jest bytea, a nie tekstem', () => {
    const sql = readFileSync(join(DEFAULT_DIR, '0003_privacy.sql'), 'utf8');
    expect(sql).toMatch(/ciphertext\s+bytea\s+NOT NULL/);
  });
});
