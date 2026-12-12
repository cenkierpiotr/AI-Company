import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

describe('migracja 0011_anchors (M1-T12)', () => {
  const file = () => listMigrationFiles().find((f) => f.startsWith('0011_'));
  it('istnieje pod numerem 0011', () => {
    expect(file()).toBe('0011_anchors.sql');
  });
  it('tworzy audit_anchors z checkami store i status oraz unikalnością (store, seq)', () => {
    const sql = readFileSync(join(DEFAULT_DIR, file()!), 'utf8');
    expect(sql).toMatch(/CREATE TABLE audit_anchors/);
    expect(sql).toMatch(/chain_head_hash\s+text NOT NULL CHECK/);
    expect(sql).toMatch(/store\s+text NOT NULL CHECK \(store IN \('worm', 'ots'\)\)/);
    expect(sql).toMatch(/status\s+text NOT NULL[^,]*CHECK \(status IN \('pending', 'confirmed'\)\)/);
    expect(sql).toMatch(/proof\s+bytea/);
    expect(sql).toMatch(/UNIQUE \(store, seq\)/);
  });
  it('kotwice są append-only (bez DELETE/TRUNCATE; UPDATE tylko status i proof)', () => {
    const sql = readFileSync(join(DEFAULT_DIR, file()!), 'utf8');
    expect(sql).toMatch(/audit_anchors_guard/);
    expect(sql).toMatch(/REVOKE ALL ON audit_anchors/);
  });
});
