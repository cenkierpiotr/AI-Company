import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');
const FILES = ['0346_itsm_tickets.sql', '0347_itsm_changes.sql'];

describe('migracje 0346-0347 ITSM (W51)', () => {
  it('istnieja', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(FILES));
  });
  it('zamkniecie i decyzja o zmianie wymagaja czlowieka, jedna zmiana na zgloszenie, dedup zgloszen, brak DELETE', () => {
    expect(read(FILES[0] as string)).toMatch(/CHECK \(\(status = 'closed'\) = \(closed_by IS NOT NULL\)\)/);
    expect(read(FILES[0] as string)).toMatch(/UNIQUE \(kind, title, requester_ref, opened_on\)/);
    expect(read(FILES[1] as string)).toMatch(/\(status IN \('approved', 'rejected', 'implemented'\)\) = \(decided_by IS NOT NULL\)/);
    expect(read(FILES[1] as string)).toMatch(/UNIQUE \(ticket_id\)/);
    for (const f of FILES) expect(read(f)).not.toMatch(/GRANT[^;]*DELETE/);
  });
  it('kolumny tekstowe ITSM na allowliscie', () => {
    const cols = FILES.flatMap((f) => [...read(f).replace(/--.*$/gm, '').matchAll(/^\s+(\w+)\s+text\b/gm)]);
    expect(cols.length).toBe(6);
    for (const c of ['itsm_tickets.title', 'itsm_changes.status']) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});
