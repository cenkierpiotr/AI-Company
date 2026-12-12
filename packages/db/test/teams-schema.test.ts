import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const FILE = '0026_teams.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8').replace(/\s+/g, ' ');

describe('migracja 0026_teams (strukturalnie)', () => {
  it('jest jedyna z numerem 0026', () => {
    const names = listMigrationFiles().map((f) => f.split('/').pop() ?? f);
    expect(names.filter((n) => n.startsWith('0026_'))).toEqual([FILE]);
  });
  it('tworzy teams i team_members, nie tworzy tasks, dodaje kolumny do tasks', () => {
    const s = sql();
    expect(s).toMatch(/CREATE TABLE teams\b/);
    expect(s).toMatch(/CREATE TABLE team_members\b/);
    expect(s).not.toMatch(/CREATE TABLE tasks\b/);
    expect(s).toMatch(/ALTER TABLE tasks ADD COLUMN team_id uuid REFERENCES teams/);
    expect(s).toMatch(/ADD COLUMN assignee_person_id uuid REFERENCES people/);
    expect(s).toMatch(/CREATE INDEX tasks_team_idx ON tasks/);
  });
  it('rola z CHECK, prawa app_rw bez DELETE', () => {
    const s = sql();
    expect(s).toMatch(/role text NOT NULL DEFAULT 'member' CHECK \(role IN \('lead', 'member'\)\)/);
    expect(s).toMatch(/PRIMARY KEY \(team_id, person_id\)/);
    expect(s).not.toMatch(/DELETE/i);
  });
});
