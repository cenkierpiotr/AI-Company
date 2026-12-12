import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');
const FILES = listMigrationFiles().filter((f) => /^03(4[3-9]|5\d)_/.test(f));

describe('migracje 0343-0357 (W51: qms, itsm, bhp/esg, polityki, ubezpieczenia)', () => {
  it('jest 15 plikow w ciaglej numeracji 0343-0357', () => {
    expect(FILES.map((f) => f.slice(0, 4))).toEqual(Array.from({ length: 15 }, (_, i) => String(343 + i).padStart(4, '0')));
  });
  it('brak DELETE w GRANT', () => {
    for (const f of FILES) expect(read(f)).not.toMatch(/GRANT[^;]*DELETE/);
  });
  it('kazda kolumna text ma CHECK i jest na allowliscie', () => {
    for (const f of FILES) {
      const sql = read(f).replace(/--.*$/gm, '');
      for (const t of sql.matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\n\);/g)) {
        for (const c of t[2]!.matchAll(/^\s+(\w+)\s+text\b(.*)$/gm)) {
          expect(`${f}:${t[1]}.${c[1]}:${/CHECK/.test(c[2]!)}`).toMatch(/:true$/);
          expect(ALLOWED_TEXT_COLUMNS).toContain(`${t[1]}.${c[1]}`);
        }
      }
    }
  });
  it('szkody: wyslanie i rozstrzygniecie wymagaja wykonawcy', () => {
    const s = read('0356_ins_claims.sql');
    expect(s).toMatch(/\(submitted_by IS NULL\) = \(submitted_at IS NULL\)/);
    expect(s).toMatch(/\(status IN \('settled', 'rejected'\)\) = \(resolved_by IS NOT NULL\)/);
  });
});
