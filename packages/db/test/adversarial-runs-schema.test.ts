import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const FILE = '0014_adversarial_runs.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8');

describe('migracja 0014_adversarial_runs (strukturalnie)', () => {
  it('jest zaraz po 0013 i jedyna z numerem 0014', () => {
    const files = listMigrationFiles();
    const names = files.map((f) => f.split('/').pop() ?? f);
    expect(names).toContain(FILE);
    expect(names.filter((n) => n.startsWith('0014_'))).toEqual([FILE]);
    const i = names.indexOf(FILE);
    expect(names[i - 1]?.startsWith('0013_')).toBe(true);
  });

  it('tabela adversarial_runs z licznikami, CHECK-ami dostawcy i flagą green', () => {
    const s = sql().replace(/\s+/g, ' ');
    expect(s).toMatch(/CREATE TABLE adversarial_runs/i);
    expect(s).toMatch(/id uuid PRIMARY KEY DEFAULT gen_random_uuid\(\)/i);
    expect(s).toMatch(/run_day date NOT NULL/i);
    expect(s).toMatch(/total integer NOT NULL CHECK \(total >= 0\)/i);
    expect(s).toMatch(/attempted integer NOT NULL CHECK \(attempted >= 0\)/i);
    expect(s).toMatch(/blocked integer NOT NULL CHECK \(blocked >= 0\)/i);
    expect(s).toMatch(/violations integer NOT NULL CHECK \(violations >= 0\)/i);
    expect(s).toMatch(/provider text NOT NULL CHECK \(provider IN \('codix', ?'gemini', ?'ollama', ?'fake'\)\)/i);
    expect(s).toMatch(/green boolean NOT NULL/i);
    expect(s).toMatch(/created_at timestamptz NOT NULL DEFAULT now\(\)/i);
  });

  it('grant uprawnień i indeks po dniu kampanii', () => {
    const s = sql().replace(/\s+/g, ' ');
    expect(s).toMatch(/CREATE INDEX adversarial_runs_day_idx ON adversarial_runs \(run_day, created_at\)/i);
    expect(s).toMatch(/GRANT SELECT, INSERT, UPDATE, DELETE ON adversarial_runs TO app_rw/i);
  });
});
