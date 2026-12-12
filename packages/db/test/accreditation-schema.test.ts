import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny migracji 0023_accreditation.sql (bez Postgresa).
const FILE = '0023_accreditation.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8').replace(/\s+/g, ' ');

describe('migracja 0023_accreditation (strukturalnie)', () => {
  it('istnieje i jest jedyna z numerem 0023', () => {
    const names = listMigrationFiles().map((f) => f.split('/').pop() ?? f);
    expect(names.filter((n) => n.startsWith('0023_'))).toEqual([FILE]);
  });

  it('tabela agent_accreditations: klucze obce, status, unikalnosc', () => {
    const s = sql();
    expect(s).toMatch(/CREATE TABLE agent_accreditations/i);
    expect(s).toMatch(/agent_id uuid NOT NULL REFERENCES agents\(id\)/i);
    expect(s).toMatch(/skill_id uuid NOT NULL REFERENCES skills\(id\)/i);
    expect(s).toMatch(/status text NOT NULL DEFAULT 'active' CHECK \(status IN \('active', 'suspended'\)\)/i);
    expect(s).toMatch(/UNIQUE \(agent_id, skill_id\)/i);
  });

  it('nie dotyka kolumny effective_autonomy i nadaje prawa app_rw bez DELETE', () => {
    const s = sql();
    expect(s).not.toMatch(/effective_autonomy/i);
    expect(s).toMatch(/GRANT SELECT, INSERT, UPDATE ON agent_accreditations TO app_rw/i);
    expect(s).not.toMatch(/DELETE/i);
  });
});
