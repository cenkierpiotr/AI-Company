import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');
const FILES = ['0380_portal_accounts.sql', '0381_portal_drafts.sql', '0382_portal_access_log.sql'];

describe('migracje 0380-0382 portale (W52)', () => {
  it('istnieja w przydzielonym zakresie 0373-0399', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(FILES));
  });
  it('bez GRANT DELETE', () => {
    expect(FILES.map(read).join('\n')).not.toMatch(/GRANT[^;]*DELETE/);
  });
  it('kolumny tekstowe na allowliscie', () => {
    const cols = FILES.flatMap((f) => [...read(f).replace(/--.*$/gm, '').matchAll(/CREATE TABLE (\w+)\s*\(([\s\S]*?)\n\);/g)].flatMap((m) => m[2]!.split('\n').map((l) => l.match(/^\s+(\w+)\s+text\b/)?.[1]).filter(Boolean).map((c) => `${m[1]}.${c}`)));
    expect(cols.length).toBeGreaterThan(0);
    for (const c of cols) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});

describe('portale: brak publikacji w schemacie', () => {
  it('draft nie ma statusu published, odrzucenie wymaga reviewed_by', () => {
    const s = readFileSync(join(DEFAULT_DIR, '0381_portal_drafts.sql'), 'utf8');
    expect(s).not.toMatch(/published/);
    expect(s).toMatch(/status <> 'discarded' OR reviewed_by IS NOT NULL/);
  });
});
