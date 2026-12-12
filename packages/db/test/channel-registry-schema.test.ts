import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

describe('migracja 0066_channel_registry (OIC-T08)', () => {
  const file = () => listMigrationFiles().find((f) => f.startsWith('0066_'));
  const sql = () => readFileSync(join(DEFAULT_DIR, file()!), 'utf8');

  it('istnieje pod numerem 0066', () => {
    expect(file()).toBe('0066_channel_registry.sql');
  });

  it('tabele channels i channel_dispatches z domyslnym statusem draft', () => {
    expect(sql()).toMatch(/CREATE TABLE channels/);
    expect(sql()).toMatch(/CREATE TABLE channel_dispatches/);
    expect(sql()).toMatch(/status\s+text NOT NULL DEFAULT 'draft'/);
    expect(sql()).toMatch(/execute_requested boolean NOT NULL DEFAULT false/);
  });

  it('wysylka (sent) wymaga execute_requested i approval_id, blokada wymaga kodu powodu', () => {
    expect(sql()).toMatch(/status <> 'sent' OR \(execute_requested AND approval_id IS NOT NULL\)/);
    expect(sql()).toMatch(/status <> 'blocked' OR reason_code IS NOT NULL/);
  });

  it('tresc tylko przez pii_vault, brak DELETE dla app_rw, kod powodu techniczny', () => {
    expect(sql()).toMatch(/draft_ref\s+uuid REFERENCES pii_vault/);
    expect(sql()).toMatch(/reason_code ~ '\^\[a-z0-9_\]\{1,64\}\$'/);
    expect(sql()).not.toMatch(/GRANT[^;]*DELETE/);
  });
});
