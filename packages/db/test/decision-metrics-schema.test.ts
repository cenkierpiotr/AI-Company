import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

describe('0018_decision_metrics.sql (struktura, M1-T09)', () => {
  const file = '0018_decision_metrics.sql';
  const sql = (): string => readFileSync(join(DEFAULT_DIR, file), 'utf8');

  it('istnieje dokładnie pod numerem 0018, po 0017_whistle', () => {
    const files = listMigrationFiles();
    expect(files).toContain(file);
    expect(files.indexOf(file)).toBe(files.indexOf('0017_whistle.sql') + 1);
  });

  it('decision_metrics nie ma żadnej kolumny osoby', () => {
    const body = /CREATE TABLE decision_metrics \(([\s\S]*?)\n\);/.exec(sql())![1]!;
    expect(body).not.toMatch(/approver|person|user|actor/i);
    expect(body).toMatch(/expanded_sections/);
    expect(body).toMatch(/outcome\s+text\s+NOT NULL CHECK/);
  });

  it('approvals dostaje shown_at, audit_sample, control_item; widok je eksponuje', () => {
    expect(sql()).toMatch(/ALTER TABLE approvals[\s\S]*shown_at[\s\S]*audit_sample[\s\S]*control_item/);
    expect(sql()).toMatch(/CREATE OR REPLACE VIEW inbox_items/);
  });

  it('GRANT tylko SELECT, INSERT (metryki niezmienne)', () => {
    expect(sql()).toMatch(/GRANT SELECT, INSERT ON decision_metrics TO app_rw/);
    expect(sql()).not.toMatch(/UPDATE, DELETE ON decision_metrics/);
  });
});
