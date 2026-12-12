import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');

describe('migracje 0180-0181 HR (W47)', () => {
  it('istnieja', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(['0180_hr_recruitment.sql', '0181_hr_onboarding_leave.sql']));
  });
  it('kandydat: podstawa prawna, retencja, anonimizacja zeruje odnosnik, unikalnosc (stanowisko, osoba)', () => {
    const s = read('0180_hr_recruitment.sql');
    expect(s).toMatch(/legal_basis\s+text NOT NULL CHECK/);
    expect(s).toMatch(/retention_until timestamptz NOT NULL/);
    expect(s).toMatch(/CHECK \(\(status = 'anonymized'\) = \(person_ref IS NULL\)\)/);
    expect(s).toMatch(/UNIQUE INDEX hr_candidates_position_person_uq/);
    expect(s).not.toMatch(/GRANT[^;]*DELETE[^;]*hr_candidates/);
  });
  it('urlop: nie zatwierdzasz wlasnego, unikalny wniosek', () => {
    const s = read('0181_hr_onboarding_leave.sql');
    expect(s).toMatch(/decided_by <> person_id/);
    expect(s).toMatch(/UNIQUE \(person_id, from_date, to_date\)/);
  });
  it('kolumny tekstowe HR na allowliscie', () => {
    const cols = [...read('0180_hr_recruitment.sql').matchAll(/^\s+(\w+)\s+text\b/gm), ...read('0181_hr_onboarding_leave.sql').matchAll(/^\s+(\w+)\s+text\b/gm)].length;
    expect(cols).toBe(9);
    for (const c of ['hr_positions.title', 'hr_candidates.legal_basis', 'hr_leave_requests.status', 'hr_onboarding_items.item']) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});
