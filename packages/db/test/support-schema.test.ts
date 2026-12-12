import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');

describe('migracje 0172-0173 (W47, obsluga klienta)', () => {
  it('istnieja w przydzielonym zakresie', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(['0172_support_tickets.sql', '0173_support_exceptions.sql']));
  });

  it('idempotencja po external_id, tresc i temat jako bytea, nadawca jako skrot SHA-256', () => {
    const sql = read('0172_support_tickets.sql');
    expect(sql).toMatch(/external_id\s+text NOT NULL UNIQUE/);
    expect(sql).toMatch(/subject\s+bytea NOT NULL/);
    expect(sql).toMatch(/body\s+bytea NOT NULL/);
    expect(sql).toMatch(/from_hash\s+text NOT NULL CHECK \(from_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
  });

  it('uprawnienia: bez DELETE, UPDATE tylko wybranych kolumn', () => {
    const all = read('0172_support_tickets.sql') + read('0173_support_exceptions.sql');
    expect(all).not.toMatch(/DELETE ON/);
    expect(all).toMatch(/GRANT UPDATE \(status, decided_by, decided_at\) ON support_exceptions TO app_rw/);
    expect(all).not.toMatch(/GRANT UPDATE \(from_hash|GRANT UPDATE \(external_id/);
  });

  it('kazda kolumna tekstowa jest na allowliscie', () => {
    for (const f of ['0172_support_tickets.sql', '0173_support_exceptions.sql']) {
      const sql = read(f).replace(/--.*$/gm, '');
      for (const t of sql.matchAll(/CREATE TABLE (\w+)\s*\(([\s\S]*?)\n\);/g)) {
        for (const line of t[2]!.split('\n')) {
          const c = line.match(/^\s+(\w+)\s+text\b/);
          if (c) expect(ALLOWED_TEXT_COLUMNS).toContain(`${t[1]}.${c[1]}`);
        }
      }
    }
  });
});
