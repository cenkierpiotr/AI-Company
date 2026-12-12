import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const FILE = '0065_dept_queues.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8').replace(/\s+/g, ' ');

describe('migracja 0065_dept_queues (strukturalnie)', () => {
  it('jest jedyna z numerem 0065', () => {
    const names = listMigrationFiles().map((f) => f.split('/').pop() ?? f);
    expect(names.filter((n) => n.startsWith('0065_'))).toEqual([FILE]);
  });
  it('tworzy cztery tabele z kluczami obcymi, bez DELETE', () => {
    const s = sql();
    for (const t of ['dept_queues', 'dept_queue_sla', 'dept_queue_items', 'dept_queue_assignments']) {
      expect(s).toMatch(new RegExp(`CREATE TABLE ${t}\\b`));
    }
    expect(s).toMatch(/task_id uuid REFERENCES tasks/);
    expect(s).toMatch(/assignee_person_id uuid REFERENCES people/);
    expect(s).not.toMatch(/DELETE/i);
  });
  it('jedna aktywna kolejka na skrzynke', () => {
    expect(sql()).toMatch(/dept_queues_mailbox_uq/);
  });
});
