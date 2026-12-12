import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const FILE = '0064_shared_mailboxes.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8').replace(/\s+/g, ' ');

describe('migracja 0064_shared_mailboxes (strukturalnie)', () => {
  it('jest jedyna z numerem 0064', () => {
    const names = listMigrationFiles().map((f) => f.split('/').pop() ?? f);
    expect(names.filter((n) => n.startsWith('0064_'))).toEqual([FILE]);
  });
  it('tworzy skrzynki i czlonkostwa z CHECK rodzaju, statusu i dostepu', () => {
    const s = sql();
    expect(s).toMatch(/CREATE TABLE shared_mailboxes\b/);
    expect(s).toMatch(/CREATE TABLE shared_mailbox_members\b/);
    expect(s).toMatch(/kind IN \('group', ?'functional'\)/);
    expect(s).toMatch(/status IN \('active', ?'archived'\)/);
    expect(s).toMatch(/access IN \('read', ?'write', ?'manage'\)/);
    expect(s).toMatch(/REFERENCES positions/);
    expect(s).toMatch(/REFERENCES people/);
  });
  it('triggery blokuja przypisania do zarchiwizowanej skrzynki i manage dla agenta', () => {
    const s = sql();
    expect(s).toMatch(/shared_mailbox_members_guard/);
    expect(s).toMatch(/shared_mailboxes_archive_guard/);
  });
  it('app_rw bez DELETE na skrzynkach', () => {
    const s = sql();
    expect(s).toMatch(/REVOKE DELETE, TRUNCATE ON shared_mailboxes/);
  });
});
