import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny migracji 0016_compliance.sql (M1-T13, bez Postgresa).
// Numeracja: fala równoległa T13/T15 dostaje 0016/0017 (nadpisuje 0106 z planu).
describe('0016_compliance.sql (struktura)', () => {
  const file = '0016_compliance.sql';
  const sql = (): string => readFileSync(join(DEFAULT_DIR, file), 'utf8');

  it('plik istnieje, numer unikalny, po 0013_llm (fala rownolegla 0014-0017)', () => {
    const files = listMigrationFiles();
    expect(files).toContain(file);
    // Sortowanie leksykalne: 0016 po 0013, przed fala 0100 (numery rezerwowane w planie).
    expect(files.indexOf(file)).toBeGreaterThan(files.indexOf('0013_llm.sql'));
    expect(files.indexOf(file)).toBeLessThan(files.indexOf('0100_web_auth.sql'));
    const nums = files.map((f) => f.slice(0, 4));
    expect(new Set(nums).size).toBe(nums.length);
  });

  it('tworzy ai_systems z klasyfikacją ryzyka i dostawcą (rejestr AI Act/RODO)', () => {
    expect(sql()).toMatch(/CREATE TABLE ai_systems/);
    expect(sql()).toMatch(/risk_class\s+text NOT NULL CHECK \(risk_class IN \('minimal', 'limited', 'high', 'unacceptable'\)\)/);
    expect(sql()).toMatch(/provider\s+text NOT NULL/);
    expect(sql()).toMatch(/purpose\s+text NOT NULL/);
    expect(sql()).toMatch(/UNIQUE \(name, version\)/);
  });

  it('powiązanie agentów z pozycją rejestru: agents.ai_system_id', () => {
    expect(sql()).toMatch(/ALTER TABLE agents[\s\S]*ADD COLUMN ai_system_id uuid/);
    expect(sql()).toMatch(/REFERENCES ai_systems \(id\)/);
  });

  it('tworzy ropa_entries (art. 30 RODO) bez treści osobowych w kolumnach tekstowych', () => {
    expect(sql()).toMatch(/CREATE TABLE ropa_entries/);
    expect(sql()).toMatch(/purpose\s+text NOT NULL/);
    expect(sql()).toMatch(/categories\s+jsonb NOT NULL/);
    expect(sql()).toMatch(/legal_basis\s+text NOT NULL/);
    expect(sql()).toMatch(/retention\s+text NOT NULL/);
    expect(sql()).toMatch(/processors\s+jsonb NOT NULL/);
  });

  it('tworzy processors z umową powierzenia (dpa_signed_at, kraj, zakres)', () => {
    expect(sql()).toMatch(/CREATE TABLE processors/);
    expect(sql()).toMatch(/dpa_signed_at\s+timestamptz/);
    expect(sql()).toMatch(/country\s+text NOT NULL/);
    expect(sql()).toMatch(/scope\s+text NOT NULL/);
    expect(sql()).toMatch(/transfer_basis\s+text/);
  });

  it('tworzy incidents i statutory_deadlines (art. 33 RODO, 72h)', () => {
    expect(sql()).toMatch(/CREATE TABLE incidents/);
    expect(sql()).toMatch(/kind\s+text NOT NULL CHECK \(kind IN \('data_breach', 'unauthorized_use', 'other'\)\)/);
    expect(sql()).toMatch(/severity\s+text NOT NULL CHECK \(severity IN \('low', 'medium', 'high'\)\)/);
    expect(sql()).toMatch(/detected_at\s+timestamptz NOT NULL/);
    expect(sql()).toMatch(/CREATE TABLE statutory_deadlines/);
    expect(sql()).toMatch(/due_at\s+timestamptz NOT NULL/);
    expect(sql()).toMatch(/tz\s+text NOT NULL DEFAULT 'Europe\/Warsaw'/);
  });

  it('rejestr tylko do edycji przez admina: grant SELECT dla app_rw, modyfikacje po stronie API', () => {
    expect(sql()).toMatch(/GRANT SELECT ON ai_systems, ropa_entries, processors, incidents, statutory_deadlines TO app_rw/);
  });

  it('nie zawiera em-dash ani sekretów', () => {
    expect(sql()).not.toContain('—');
    expect(sql()).not.toMatch(/password\s*[:=]|api[_-]?key\s*[:=]/i);
  });
});
