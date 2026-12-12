import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');
const FILES = ['0110_compliance_gates.sql', '0111_consents_suppression.sql', '0112_leadgen_sources.sql'];

describe('migracje M4 (strukturalnie)', () => {
  it('pliki istnieja, numery unikalne', () => {
    const files = listMigrationFiles();
    for (const f of FILES) expect(files).toContain(f);
    const nums = files.map((f) => f.slice(0, 4));
    expect(new Set(nums).size).toBe(nums.length);
  });

  it('0110: fail closed, jeden wiersz, domyslnie dpia pending i pusta mapa execute', () => {
    const sql = read('0110_compliance_gates.sql');
    expect(sql).toMatch(/dpia\s+text NOT NULL DEFAULT 'pending'/);
    expect(sql).toMatch(/execute_allowed\s+jsonb NOT NULL DEFAULT '\{\}'::jsonb/);
    expect(sql).toMatch(/CHECK \(id = 1\)/);
    expect(sql).not.toMatch(/GRANT[^;]*(DELETE|INSERT)/);
  });

  it('0111: tylko hash adresu, suppression bez UPDATE/DELETE', () => {
    const sql = read('0111_consents_suppression.sql');
    expect(sql).not.toMatch(/\bemail\s+text/);
    expect(sql).toMatch(/email_hash\s+text PRIMARY KEY/);
    expect(sql).toMatch(/GRANT SELECT, INSERT ON suppression_list/);
    expect(sql).not.toMatch(/GRANT[^;]*DELETE/);
  });

  it('0112: podstawa prawna NOT NULL, dedup_key unikalny, taint untrusted, email tylko enc+hash', () => {
    const sql = read('0112_leadgen_sources.sql');
    expect(sql).toMatch(/legal_basis\s+text NOT NULL/);
    expect(sql).toMatch(/retention_days\s+integer NOT NULL/);
    expect(sql).toMatch(/UNIQUE INDEX leads_dedup_key_uq ON leads \(dedup_key\)/);
    expect(sql).toMatch(/taint\s+text NOT NULL DEFAULT 'untrusted' CHECK \(taint = 'untrusted'\)/);
    expect(sql).toMatch(/email_enc\s+bytea NOT NULL/);
    expect(sql).not.toMatch(/\bemail\s+text/);
  });

  it('brak em-dash', () => {
    for (const f of FILES) expect(read(f)).not.toContain('—');
  });
});
