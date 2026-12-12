import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');
const POL = ['0352_pol_documents.sql', '0353_pol_versions.sql', '0354_pol_acknowledgements.sql'];
const INS = ['0355_ins_policies.sql', '0356_ins_claims.sql', '0357_ins_renewals.sql'];
const cols = (files: string[]) => files.flatMap((f) => [...read(f).replace(/--.*$/gm, '').matchAll(/^\s+(\w+)\s+text\b/gm)]);

describe('migracje 0352-0357 polityki i ubezpieczenia (W51)', () => {
  it('istnieja', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining([...POL, ...INS]));
  });
  it('polityki: opublikowanie ma wykonawce, jedna otwarta i jedna opublikowana wersja, potwierdzenie unikalne, brak UPDATE potwierdzen', () => {
    const v = read(POL[1] as string);
    expect(v).toMatch(/\(status IN \('published', 'superseded'\)\) = \(published_by IS NOT NULL\)/);
    expect(v).toMatch(/UNIQUE INDEX pol_versions_open_uq/);
    expect(v).toMatch(/UNIQUE INDEX pol_versions_published_uq/);
    expect(read(POL[2] as string)).toMatch(/UNIQUE \(version_id, employee_ref\)/);
    expect(read(POL[2] as string)).not.toMatch(/GRANT UPDATE/);
  });
  it('ubezpieczenia: wyslanie, rozstrzygniecie i decyzja maja wykonawce, bez kwot, brak DELETE', () => {
    expect(read(INS[1] as string)).toMatch(/\(status IN \('submitted', 'settled', 'rejected'\)\) = \(submitted_by IS NOT NULL\)/);
    expect(read(INS[1] as string)).toMatch(/\(status IN \('settled', 'rejected'\)\) = \(resolved_by IS NOT NULL\)/);
    expect(read(INS[2] as string)).toMatch(/\(status = 'decided'\) = \(decision IS NOT NULL\)/);
    expect(read(INS[0] as string)).toMatch(/CHECK \(end_on > start_on\)/);
    for (const f of [...POL, ...INS]) {
      expect(read(f)).not.toMatch(/GRANT[^;]*DELETE/);
      expect(read(f)).not.toMatch(/amount|premium|currency|price/i);
    }
  });
  it('kolumny tekstowe na allowliscie', () => {
    expect(cols(POL).length).toBe(6);
    expect(cols(INS).length).toBe(8);
    for (const c of ['pol_documents.code', 'pol_versions.content_ref', 'ins_policies.number', 'ins_renewals.decision']) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});
