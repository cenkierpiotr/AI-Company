import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny migracji 0015_skills.sql (bez Postgresa).
// Numer 0015 nadpisuje 0103 z planu: sekwencja bazowa kończy się na 0013_llm + 0100_web_auth,
// kolejne migracje M1 dostają numery od 0014 w górę, żeby nie kolidować z rezerwacją 0101-0107.
const FILE = '0015_skills.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8');

describe('migracja 0015_skills (strukturalnie)', () => {
  it('zaraz po 0014_adversarial_runs i jedyna z numerem 0015 (przed 0100_web_auth w sortowaniu)', () => {
    const files = listMigrationFiles();
    const names = files.map((f) => f.split('/').pop() ?? f);
    expect(names).toContain(FILE);
    expect(names.filter((n) => n.startsWith('0015_'))).toEqual([FILE]);
    // Sortowanie plików jest leksykograficzne: 0014 < 0015 < 0016 < 0100.
    expect(names.indexOf(FILE)).toBe(names.indexOf('0014_adversarial_runs.sql') + 1);
    expect(names.indexOf(FILE)).toBe(names.indexOf('0016_compliance.sql') - 1);
  });

  it('tabela skills: semver, manifest jsonb, sufit autonomii, statusy', () => {
    const s = sql().replace(/\s+/g, ' ');
    expect(s).toMatch(/CREATE TABLE skills/i);
    expect(s).toMatch(/name text NOT NULL UNIQUE/);
    expect(s).toMatch(/version text NOT NULL CHECK/i);
    expect(s).toMatch(/manifest jsonb NOT NULL/i);
    expect(s).toMatch(/max_autonomy smallint NOT NULL DEFAULT 1 CHECK \(max_autonomy BETWEEN 1 AND 4\)/i);
    expect(s).toMatch(/tests_ref text NOT NULL/i);
    expect(s).toMatch(/status text NOT NULL DEFAULT 'draft' CHECK \(status IN \('draft', ?'active', ?'retired'\)\)/i);
    expect(s).toMatch(/installed_by uuid REFERENCES user_accounts\(id\)/i);
    expect(s).toMatch(/installed_at timestamptz NOT NULL DEFAULT now\(\)/i);
  });

  it('tabela skill_versions: przegląd prawny, taint, klasa ryzyka, CI, hash', () => {
    const s = sql().replace(/\s+/g, ' ');
    expect(s).toMatch(/CREATE TABLE skill_versions/i);
    expect(s).toMatch(/skill_id uuid NOT NULL REFERENCES skills\(id\) ON DELETE CASCADE/i);
    expect(s).toMatch(/semver text NOT NULL/i);
    expect(s).toMatch(/hash text NOT NULL/i);
    expect(s).toMatch(/legal_basis text NOT NULL/i);
    expect(s).toMatch(/review_by timestamptz NOT NULL/i);
    expect(s).toMatch(/owner text NOT NULL/i);
    expect(s).toMatch(/max_taint text NOT NULL CHECK \(max_taint IN \('trusted', ?'internal', ?'untrusted'\)\)/i);
    expect(s).toMatch(/risk_class text NOT NULL CHECK \(risk_class IN \('low', ?'medium', ?'high', ?'critical'\)\)/i);
    expect(s).toMatch(/ci_status text NOT NULL DEFAULT 'pending' CHECK \(ci_status IN \('pending', ?'green', ?'red'\)\)/i);
    expect(s).toMatch(/PRIMARY KEY \(skill_id, ?semver\)/i);
  });

  it('powiązanie manifestu agenta z wersjami skilli', () => {
    const s = sql().replace(/\s+/g, ' ');
    expect(s).toMatch(/ALTER TABLE agent_manifests ADD COLUMN skill_version_ids uuid\[\] NOT NULL DEFAULT '\{\}'/i);
  });

  it('bez em-dash i bez PII w komentarzach', () => {
    const s = sql();
    expect(s).not.toMatch(/—/);
    expect(s.toLowerCase()).not.toMatch(/pesel|email|nip|iban/);
  });
});
