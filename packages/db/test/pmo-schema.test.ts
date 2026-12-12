import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');

describe('migracje 0280-0282 PMO (W49)', () => {
  it('istnieja', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(['0280_pmo_risks_stakeholders.sql', '0281_pmo_change_requests.sql', '0282_pmo_retro_lessons.sql']));
  });
  it('ryzyko: ocena = p x w, akceptacja wymaga czlowieka, unikalnosc', () => {
    const s = read('0280_pmo_risks_stakeholders.sql');
    expect(s).toMatch(/CHECK \(score = probability \* impact\)/);
    expect(s).toMatch(/status NOT IN \('accepted', 'closed'\) OR decided_by IS NOT NULL/);
    expect(s).toMatch(/UNIQUE \(project_id, person_ref\)/);
  });
  it('zmiana: decyzja wymaga analizy; lekcja publikowana ma kb_ref', () => {
    expect(read('0281_pmo_change_requests.sql')).toMatch(/status = 'submitted' OR impact_overall IS NOT NULL/);
    expect(read('0282_pmo_retro_lessons.sql')).toMatch(/\(status = 'published'\) = \(kb_ref IS NOT NULL\)/);
  });
  it('kolumny tekstowe PMO na allowliscie', () => {
    for (const c of ['pmo_risks.title', 'pmo_change_requests.analysis', 'pmo_lessons.status']) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});
