import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');

describe('migracje 0400-0401 PR (W53)', () => {
  it('istnieja', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(['0400_pr_statements.sql', '0401_pr_media_mentions.sql']));
  });
  it('komunikat: autor nie decyduje, unikalnosc (rodzaj, tytul) poza odrzuconymi, brak DELETE', () => {
    const s = read('0400_pr_statements.sql');
    expect(s).toMatch(/CHECK \(decided_by IS NULL OR decided_by <> drafted_by\)/);
    expect(s).toMatch(/UNIQUE INDEX pr_statements_kind_title_uq ON pr_statements \(kind, title\) WHERE status <> 'rejected'/);
    expect(s).not.toMatch(/GRANT[^;]*DELETE/);
  });
  it('wzmianka: idempotencja po external_id', () => {
    expect(read('0401_pr_media_mentions.sql')).toMatch(/external_id text NOT NULL UNIQUE/);
  });
  it('kolumny tekstowe PR na allowliscie', () => {
    const n = [...read('0400_pr_statements.sql').matchAll(/^\s+(\w+)\s+text\b/gm), ...read('0401_pr_media_mentions.sql').matchAll(/^\s+(\w+)\s+text\b/gm)].length;
    expect(n).toBe(8);
    for (const c of ['pr_statements.kind', 'pr_statements.body', 'pr_media_mentions.sentiment']) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});
