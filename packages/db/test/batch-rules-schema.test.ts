import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const FILE = '0028_batch_rules.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8').replace(/\s+/g, ' ');

describe('migracja 0028_batch_rules (strukturalnie)', () => {
  it('istnieje i jest jedyna z numerem 0028', () => {
    const names = listMigrationFiles().map((f) => f.split('/').pop() ?? f);
    expect(names.filter((n) => n.startsWith('0028_'))).toEqual([FILE]);
  });

  it('tabela batch_rules z progiem, biala lista jsonb i autorem', () => {
    const s = sql();
    expect(s).toMatch(/CREATE TABLE batch_rules/i);
    expect(s).toMatch(/intent_type text NOT NULL/i);
    expect(s).toMatch(/max_amount_minor bigint NOT NULL CHECK \(max_amount_minor >= 0\)/i);
    expect(s).toMatch(/whitelist jsonb NOT NULL/i);
    expect(s).toMatch(/created_by uuid NOT NULL REFERENCES user_accounts\(id\)/i);
    expect(s).toMatch(/GRANT SELECT, INSERT ON batch_rules TO app_rw/i);
  });

  it('widok metryk per proces bez identyfikatora osoby', () => {
    const s = sql();
    expect(s).toMatch(/CREATE (OR REPLACE )?VIEW process_edit_free_rate/i);
    expect(s).not.toMatch(/approver_id/i);
  });
});
