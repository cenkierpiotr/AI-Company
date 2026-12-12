import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const FILE = '0010_policies.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8');

describe('migracja 0010_policies (strukturalnie)', () => {
  it('jest zaraz po 0009 i jedyna z numerem 0010', () => {
    const files = listMigrationFiles();
    const names = files.map((f) => f.split('/').pop() ?? f);
    expect(names).toContain(FILE);
    expect(names.filter((n) => n.startsWith('0010_'))).toEqual([FILE]);
    const i = names.indexOf(FILE);
    expect(names[i - 1]?.startsWith('0009_')).toBe(true);
  });

  it('tabela policies z CHECK-ami poziomów, scope i effective <= max', () => {
    const s = sql().replace(/\s+/g, ' ');
    expect(s).toMatch(/CREATE TABLE policies/i);
    expect(s).toMatch(/scope text NOT NULL CHECK \(scope IN \('instance', ?'agent'\)\)/i);
    expect(s).toMatch(/max_autonomy smallint NOT NULL DEFAULT 1 CHECK \(max_autonomy BETWEEN 1 AND 4\)/i);
    expect(s).toMatch(/effective_autonomy smallint NOT NULL DEFAULT 1 CHECK \(effective_autonomy BETWEEN 1 AND 4\)/i);
    expect(s).toMatch(/CHECK \(effective_autonomy <= max_autonomy\)/i);
    expect(s).toMatch(/reason text NOT NULL/i);
    expect(s).toMatch(/set_by uuid REFERENCES user_accounts\(id\)/i);
    expect(s).toMatch(/set_at timestamptz NOT NULL DEFAULT now\(\)/i);
  });

  it('spójność scope i target_id oraz unikalność', () => {
    const s = sql().replace(/\s+/g, ' ');
    expect(s).toMatch(/\(scope = 'instance' AND target_id IS NULL\) OR \(scope = 'agent' AND target_id IS NOT NULL\)/i);
    expect(s).toMatch(/CREATE UNIQUE INDEX \w+ ON policies \(scope, COALESCE\(target_id::text, ''\)\)/i);
  });
});
