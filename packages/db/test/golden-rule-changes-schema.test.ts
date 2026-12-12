import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

describe('migracja 0085_golden_rule_changes (OIC-T12)', () => {
  const file = () => listMigrationFiles().find((f) => f.startsWith('0085_'));
  const sql = () => readFileSync(join(DEFAULT_DIR, file()!), 'utf8');

  it('istnieje pod numerem 0085', () => {
    expect(file()).toBe('0085_golden_rule_changes.sql');
  });

  it('propozycje: domyslnie pending, decyzja tylko przez czlowieka i nigdy autora', () => {
    expect(sql()).toMatch(/CREATE TABLE golden_rule_changes/);
    expect(sql()).toMatch(/status\s+text NOT NULL DEFAULT 'pending'/);
    expect(sql()).toMatch(/decided_by ~ '\^human:/);
    expect(sql()).toMatch(/decided_by <> proposed_by/);
    expect(sql()).toMatch(/\(status = 'approved'\) = \(new_version IS NOT NULL\)/);
  });

  it('unikalnosc: idempotencja per autor i nowa wersja reguly', () => {
    expect(sql()).toMatch(/UNIQUE INDEX golden_rule_changes_idem_uq ON golden_rule_changes \(proposed_by, idempotency_key\)/);
    expect(sql()).toMatch(/UNIQUE INDEX golden_rule_changes_new_version_uq ON golden_rule_changes \(rule_id, new_version\)/);
  });

  it('wersje regul append-only, brak DELETE, kolumnowy UPDATE tylko decyzji', () => {
    expect(sql()).toMatch(/CREATE TABLE golden_rule_versions/);
    expect(sql()).toMatch(/GRANT UPDATE \(status, decided_by, decided_at, decision_note, new_version\) ON golden_rule_changes/);
    expect(sql()).not.toMatch(/GRANT[^;]*DELETE/);
    expect(sql()).not.toMatch(/GRANT UPDATE[^;]*golden_rule_versions/);
  });
});
