import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

describe('migracja 0069_channel_real_gate (OIC-T10)', () => {
  const file = () => listMigrationFiles().find((f) => f.startsWith('0069_'));
  const sql = () => readFileSync(join(DEFAULT_DIR, file()!), 'utf8');

  it('istnieje pod numerem 0069', () => {
    expect(file()).toBe('0069_channel_real_gate.sql');
  });

  it('realny adapter domyslnie wylaczony', () => {
    expect(sql()).toMatch(/real_enabled boolean NOT NULL DEFAULT false/);
  });

  it('wlaczenie wymaga odniesienia do decyzji', () => {
    expect(sql()).toMatch(/NOT real_enabled OR real_decision_ref IS NOT NULL/);
  });
});
