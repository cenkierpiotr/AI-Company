import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');
const FILES = ['0343_qms_nonconformities.sql', '0344_qms_capa.sql', '0345_qms_reviews.sql'];

describe('migracje 0343-0345 QMS (W51)', () => {
  it('istnieja', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(FILES));
  });
  it('zamkniecie, weryfikacja i zatwierdzenie wymagaja czlowieka (kolumna *_by), unikalnosc, brak DELETE', () => {
    expect(read(FILES[0] as string)).toMatch(/CHECK \(\(status = 'closed'\) = \(closed_by IS NOT NULL\)\)/);
    expect(read(FILES[1] as string)).toMatch(/CHECK \(\(status = 'verified'\) = \(verified_by IS NOT NULL\)\)/);
    expect(read(FILES[1] as string)).toMatch(/UNIQUE \(nc_id, kind, title\)/);
    expect(read(FILES[2] as string)).toMatch(/CHECK \(\(status = 'approved'\) = \(approved_by IS NOT NULL\)\)/);
    for (const f of FILES) expect(read(f)).not.toMatch(/GRANT[^;]*DELETE/);
  });
  it('kolumny tekstowe QMS na allowliscie', () => {
    const cols = FILES.flatMap((f) => [...read(f).replace(/--.*$/gm, '').matchAll(/^\s+(\w+)\s+text\b/gm)]);
    expect(cols.length).toBe(9);
    for (const c of ['qms_nonconformities.title', 'qms_capa_actions.status', 'qms_reviews.period']) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});
