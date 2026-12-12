import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');

describe('migracje 0283-0284 AGILE (W49)', () => {
  it('istnieja', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(['0283_agile_backlog_sprints.sql', '0284_agile_retros.sql']));
  });
  it('sprint: start < koniec, jeden aktywny na projekt, zamkniecie wymaga czlowieka', () => {
    const s = read('0283_agile_backlog_sprints.sql');
    expect(s).toMatch(/CHECK \(start_on < end_on\)/);
    expect(s).toMatch(/UNIQUE INDEX agile_sprints_one_active_idx ON agile_sprints \(project_id\) WHERE status = 'active'/);
    expect(s).toMatch(/\(status = 'closed'\) = \(closed_by IS NOT NULL\)/);
    expect(s).toMatch(/UNIQUE \(project_id, title\)/);
  });
  it('pozycja: fibonacci, spojnosc statusu ze sprintem i data ukonczenia', () => {
    const s = read('0283_agile_backlog_sprints.sql');
    expect(s).toMatch(/points IN \(1, 2, 3, 5, 8, 13, 21\)/);
    expect(s).toMatch(/\(status = 'backlog'\) = \(sprint_id IS NULL\)/);
    expect(s).toMatch(/\(status = 'done'\) = \(done_on IS NOT NULL\)/);
  });
  it('retro: jedna na sprint, akcja wymaga decyzji czlowieka', () => {
    const s = read('0284_agile_retros.sql');
    expect(s).toMatch(/UNIQUE \(sprint_id\)/);
    expect(s).toMatch(/status NOT IN \('approved', 'rejected'\) OR decided_by IS NOT NULL/);
    expect(s).toMatch(/UNIQUE \(retro_id, kind, body\)/);
  });
  it('kolumny tekstowe AGILE na allowliscie', () => {
    for (const c of ['agile_sprints.goal', 'agile_backlog_items.description', 'agile_retro_items.body', 'agile_retro_items.status']) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});
