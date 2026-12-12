import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const FILE = '0067_queue_escalations.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8').replace(/\s+/g, ' ');

describe('migracja 0067_queue_escalations (strukturalnie)', () => {
  it('jest jedyna z numerem 0067', () => {
    const names = listMigrationFiles().map((f) => f.split('/').pop() ?? f);
    expect(names.filter((n) => n.startsWith('0067_'))).toEqual([FILE]);
  });
  it('tworzy lancuch i eskalacje z kluczem idempotencji (item_id, level)', () => {
    const s = sql();
    expect(s).toMatch(/CREATE TABLE queue_escalation_chain\b/);
    expect(s).toMatch(/CREATE TABLE queue_escalations\b/);
    expect(s).toMatch(/PRIMARY KEY \(item_id, level\)/);
    expect(s).toMatch(/raci_role text NOT NULL CHECK \(raci_role IN \('R', 'A', 'C', 'I'\)\)/);
    expect(s).toMatch(/delegation_id uuid REFERENCES delegations/);
  });
  it('eskalacje bez DELETE', () => {
    expect(sql()).not.toMatch(/DELETE[^;]*ON queue_escalations\b/);
    expect(sql()).not.toMatch(/GRANT DELETE ON queue_escalations\b/);
  });
});
