import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');

describe('migracje 0292-0294 lean-sixsigma (W49)', () => {
  it('istnieja', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(['0292_lean_projects_metrics.sql', '0293_lean_causes_measurements.sql', '0294_lean_gates_benefits.sql']));
  });
  it('projekt: faza DMAIC, poza define wymaga celu i problemu, unikalnosc', () => {
    const s = read('0292_lean_projects_metrics.sql');
    expect(s).toMatch(/phase IN \('define', 'measure', 'analyze', 'improve', 'control', 'closed'\)/);
    expect(s).toMatch(/phase = 'define' OR \(problem IS NOT NULL AND goal IS NOT NULL\)/);
    expect(s).toMatch(/UNIQUE \(project_id, name\)/);
    expect(s).toMatch(/direction IN \('lower_better', 'higher_better'\)/);
  });
  it('pomiary i przyczyny: etapy, idempotencja, 5 Why z poziomem', () => {
    const s = read('0293_lean_causes_measurements.sql');
    expect(s).toMatch(/stage IN \('before', 'after', 'control'\)/);
    expect(s).toMatch(/UNIQUE \(metric_id, stage, measured_on\)/);
    expect(s).toMatch(/\(kind = 'why5'\) = \(why_level IS NOT NULL\)/);
  });
  it('bramki: tylko o jeden krok, decyzja wymaga decydenta; korzysci w groszach', () => {
    const s = read('0294_lean_gates_benefits.sql');
    expect(s).toMatch(/\(status = 'pending'\) = \(decided_by IS NULL\)/);
    expect(s).toMatch(/from_phase = 'define' AND to_phase = 'measure'/);
    expect(s).toMatch(/amount_minor bigint NOT NULL CHECK \(amount_minor >= 0\)/);
    expect(s).toMatch(/\(status = 'confirmed'\) = \(confirmed_by IS NOT NULL\)/);
  });
  it('kolumny tekstowe lean-sixsigma na allowliscie', () => {
    for (const c of ['ls_projects.title', 'ls_causes.cause', 'ls_gates.status', 'ls_benefits.description']) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});
