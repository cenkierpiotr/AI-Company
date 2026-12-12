import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const FILES = ['0260_projects.sql', '0261_project_dependencies.sql', '0262_project_resources.sql', '0263_project_budget.sql', '0264_project_acceptance.sql'];
const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');

describe('migracje 0260-0264 projects (W49)', () => {
  it('istnieja i mieszcza sie w zakresie 0260-0279', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(FILES));
    for (const f of FILES) {
      const n = Number(f.slice(0, 4));
      expect(n).toBeGreaterThanOrEqual(260);
      expect(n).toBeLessThanOrEqual(279);
    }
  });
  it('projekt: unikalny kod, metodyka z CHECK, aktywny wymaga zatwierdzenia czlowieka', () => {
    const s = read('0260_projects.sql');
    expect(s).toMatch(/code\s+text NOT NULL UNIQUE/);
    expect(s).toMatch(/methodology IN \('waterfall', 'prince2', 'pmbok'\)/);
    expect(s).toMatch(/status NOT IN \('active', 'closed'\) OR approved_by IS NOT NULL/);
  });
  it('zaleznosci: bez samozaleznosci, para unikalna', () => {
    const s = read('0261_project_dependencies.sql');
    expect(s).toMatch(/predecessor_id <> successor_id/);
    expect(s).toMatch(/PRIMARY KEY \(predecessor_id, successor_id\)/);
  });
  it('zasoby: odnosnik osoby zerowalny (RODO), potwierdzony przydzial wymaga czlowieka', () => {
    const s = read('0262_project_resources.sql');
    expect(s).toMatch(/ref_id\s+uuid,/);
    expect(s).toMatch(/\(status = 'confirmed'\) = \(confirmed_by IS NOT NULL\)/);
    expect(s).toMatch(/GRANT DELETE ON project_absences, project_assignments/);
  });
  it('budzet: kwoty bigint, zatwierdzony wymaga approved_by, koszt idempotentny po entry_ref', () => {
    const s = read('0263_project_budget.sql');
    expect(s).toMatch(/\(status = 'approved'\) = \(approved_by IS NOT NULL\)/);
    expect(s).toMatch(/PRIMARY KEY \(project_id, entry_ref\)/);
    expect(s).not.toMatch(/currency|waluta/i);
  });
  it('odbior: podpisany wymaga signed_by, jeden aktywny odbior na kamien, faktura raz na odbior', () => {
    const s = read('0264_project_acceptance.sql');
    expect(s).toMatch(/\(status = 'signed'\) = \(signed_by IS NOT NULL\)/);
    expect(s).toMatch(/UNIQUE INDEX project_acceptances_milestone_uq[^;]*WHERE status <> 'rejected'/);
    expect(s).toMatch(/acceptance_id uuid NOT NULL UNIQUE/);
  });
  it('wszystkie kolumny tekstowe na allowliscie', () => {
    const allowed = new Set(ALLOWED_TEXT_COLUMNS);
    for (const f of FILES) {
      const sql = read(f).replace(/--.*$/gm, '');
      for (const m of sql.matchAll(/CREATE TABLE (\w+)\s*\(([\s\S]*?)\n\);/g)) {
        for (const line of m[2]!.split('\n')) {
          const c = line.match(/^\s+(\w+)\s+text\b/);
          if (c) expect(allowed.has(`${m[1]}.${c[1]}`), `${m[1]}.${c[1]}`).toBe(true);
        }
      }
    }
  });
});
