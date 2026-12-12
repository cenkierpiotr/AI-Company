import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny migracji 0024_delegations.sql (bez Postgresa).
const FILE = '0024_delegations.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8').replace(/\s+/g, ' ');

describe('migracja 0024_delegations (strukturalnie)', () => {
  it('istnieje i jest jedyna z numerem 0024', () => {
    const names = listMigrationFiles().map((f) => f.split('/').pop() ?? f);
    expect(names.filter((n) => n.startsWith('0024_'))).toEqual([FILE]);
  });

  it('zastepca i zastepowany tylko jako czlowiek (zlozony FK na people)', () => {
    const s = sql();
    expect(s).toMatch(/to_kind text NOT NULL DEFAULT 'human' CHECK \(to_kind = 'human'\)/i);
    expect(s).toMatch(/FOREIGN KEY \(to_person_id, to_kind\) REFERENCES people \(id, kind\)/i);
    expect(s).toMatch(/FOREIGN KEY \(from_person_id, from_kind\) REFERENCES people \(id, kind\)/i);
  });

  it('okno czasu, brak samodelegacji, powod jako kod, bez DELETE', () => {
    const s = sql();
    expect(s).toMatch(/CHECK \(valid_to > valid_from\)/i);
    expect(s).toMatch(/CHECK \(from_person_id <> to_person_id\)/i);
    expect(s).toMatch(/reason_code text NOT NULL CHECK/i);
    expect(s).toMatch(/GRANT SELECT, INSERT, UPDATE ON delegations TO app_rw/i);
    expect(s).not.toMatch(/GRANT[^;]*DELETE/i);
  });
});
