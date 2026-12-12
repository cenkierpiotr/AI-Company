import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');
const FILES = ['0348_bhp_accidents.sql', '0349_bhp_trainings.sql', '0350_bhp_risk_assessments.sql', '0351_esg_indicators.sql'];

describe('migracje 0348-0351 BHP i ESG (W51)', () => {
  it('istnieja', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(FILES));
  });
  it('wypadki: pseudonim uuid, retencja, zamkniecie ma wykonawce; ocena i publikacja wymagaja czlowieka', () => {
    const a = read(FILES[0] as string);
    expect(a).toMatch(/person_ref\s+uuid NOT NULL/);
    expect(a).toMatch(/retention_until\s+date NOT NULL/);
    expect(a).toMatch(/CHECK \(\(status = 'closed'\) = \(closed_by IS NOT NULL\)\)/);
    expect(read(FILES[2] as string)).toMatch(/CHECK \(\(status = 'approved'\) = \(approved_by IS NOT NULL\)\)/);
    expect(read(FILES[2] as string)).toMatch(/score = probability \* severity/);
    expect(read(FILES[3] as string)).toMatch(/CHECK \(\(status = 'published'\) = \(published_by IS NOT NULL\)\)/);
    expect(read(FILES[3] as string)).toMatch(/UNIQUE \(code, period\)/);
  });
  it('brak DELETE; szkolenia tylko INSERT', () => {
    for (const f of FILES) expect(read(f)).not.toMatch(/GRANT[^;]*DELETE/);
    expect(read(FILES[1] as string)).not.toMatch(/GRANT UPDATE/);
  });
  it('kolumny tekstowe BHP i ESG na allowliscie', () => {
    const cols = FILES.flatMap((f) => [...read(f).replace(/--.*$/gm, '').matchAll(/^\s+(\w+)\s+text\b/gm)]);
    expect(cols.length).toBe(13);
    for (const c of ['bhp_accidents.category', 'bhp_trainings.kind', 'esg_indicators.period']) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});
