import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

describe('migracja 0012_notify (M1-T14)', () => {
  const file = () => listMigrationFiles().find((f) => f.startsWith('0012_'));
  it('istnieje pod numerem 0012', () => {
    expect(file()).toBe('0012_notify.sql');
  });
  it('tworzy notification_prefs i notification_queue z release_at oraz indeksem czesciowym', () => {
    const sql = readFileSync(join(DEFAULT_DIR, file()!), 'utf8');
    expect(sql).toMatch(/CREATE TABLE notification_prefs/);
    expect(sql).toMatch(/CREATE TABLE notification_queue/);
    expect(sql).toMatch(/release_at\s+timestamptz NOT NULL/);
    expect(sql).toMatch(/ON notification_queue[^;]*WHERE released_at IS NULL/s);
  });
  it('kolejka nie ma kolumny z trescia powiadomienia (tylko referencja)', () => {
    const sql = readFileSync(join(DEFAULT_DIR, file()!), 'utf8');
    expect(sql).not.toMatch(/\b(body|content|message)\b\s+text/i);
  });
});
