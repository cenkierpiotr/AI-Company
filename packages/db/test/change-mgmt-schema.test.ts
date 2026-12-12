import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');

describe('migracje 0289-0290 change-mgmt (W49)', () => {
  it('istnieja', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(['0289_change_mgmt_initiatives.sql', '0290_change_mgmt_comms.sql']));
  });
  it('inicjatywa: statusy, zatwierdzenie wymaga czlowieka, unikalnosc', () => {
    const s = read('0289_change_mgmt_initiatives.sql');
    expect(s).toMatch(/status IN \('proposed', 'assessed', 'approved', 'rolled_out', 'closed'\)/);
    expect(s).toMatch(/status NOT IN \('approved', 'rolled_out', 'closed'\) OR approved_by IS NOT NULL/);
    expect(s).toMatch(/UNIQUE \(initiative_id, group_name\)/);
    expect(s).toMatch(/readiness\s+integer NOT NULL CHECK \(readiness BETWEEN 1 AND 5\)/);
  });
  it('komunikacja: wysylka tylko po zatwierdzeniu, adopcja 0-100', () => {
    const s = read('0290_change_mgmt_comms.sql');
    expect(s).toMatch(/CHECK \(\(status = 'draft'\) = \(approved_by IS NULL\)\)/);
    expect(s).toMatch(/CHECK \(\(status = 'sent'\) = \(sent_at IS NOT NULL\)\)/);
    expect(s).toMatch(/adoption_pct BETWEEN 0 AND 100/);
    expect(s).toMatch(/UNIQUE \(initiative_id, group_name, measured_on\)/);
  });
  it('kolumny tekstowe change-mgmt na allowliscie', () => {
    for (const c of ['cm_initiatives.title', 'cm_comm_items.message', 'cm_comm_items.status']) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});
