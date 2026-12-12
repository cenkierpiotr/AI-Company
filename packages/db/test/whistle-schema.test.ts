import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny migracji 0017_whistle.sql (bez Postgresa). Behawioralny: whistle.int.test.ts.
describe('0017_whistle.sql (struktura, M1-T15)', () => {
  const file = '0017_whistle.sql';
  // Komentarze stripowane, żeby negatywne wzorce nie łapały słów z opisów (wzorzec schema-no-pii).
  const sql = (): string => readFileSync(join(DEFAULT_DIR, file), 'utf8').replace(/--.*$/gm, '');

  it('istnieje dokładnie pod numerem 0017, po 0013 (fala równoległa 0014-0016) i przed 0100_web_auth', () => {
    const files = listMigrationFiles();
    expect(files).toContain(file);
    // Sortowanie migracji jest leksykalne: 0017 stosuje się przed 0100_web_auth.
    expect(files.indexOf(file)).toBeGreaterThan(files.indexOf('0013_llm.sql'));
    expect(files.indexOf(file)).toBeLessThan(files.indexOf('0100_web_auth.sql'));
  });

  it('tworzy whistle_reports z ciphertext bytea, received_at, status i bez kolumn identyfikujących', () => {
    expect(sql()).toMatch(/CREATE TABLE whistle_reports\b/);
    expect(sql()).toMatch(/id\s+uuid PRIMARY KEY DEFAULT gen_random_uuid\(\)/);
    expect(sql()).toMatch(/received_at\s+timestamptz NOT NULL/);
    expect(sql()).toMatch(/ciphertext\s+bytea NOT NULL/);
    expect(sql()).toMatch(/status\s+text NOT NULL DEFAULT 'new' CHECK \(status IN \('new', 'acknowledged', 'closed'\)\)/);
    // Anonimowość: żadnej kolumny, która mogłaby identyfikować zgłaszającego.
    expect(sql()).not.toMatch(/\b(ip|ip_addr|user_agent|session_id|reporter|reporter_id|email|phone|sender)\b/i);
    // Termin potwierdzenia przyjęcia: kolumna ustawowa w tej samej migracji (M0-T13 niezmeregowane).
    expect(sql()).toMatch(/ack_due_at\s+timestamptz/);
  });

  it('zgłoszenia mają unikalny numer podręczny (case_number) do weryfikacji przyjęcia', () => {
    expect(sql()).toMatch(/case_number\s+text NOT NULL UNIQUE/);
  });

  it('tworzy ai_literacy_records z FK do people i unikalnym (person_id, module)', () => {
    expect(sql()).toMatch(/CREATE TABLE ai_literacy_records\b/);
    expect(sql()).toMatch(/person_id\s+uuid NOT NULL REFERENCES people/);
    expect(sql()).toMatch(/module\s+text NOT NULL CHECK \(module IN \('ai-act-basics', 'ai-risk-classes', 'ai-tools-practice'\)\)/);
    expect(sql()).toMatch(/completed_at\s+timestamptz NOT NULL/);
    expect(sql()).toMatch(/UNIQUE \(person_id, module\)/);
  });

  it('domyślna rola odbioru zgłoszeń to compliance w instance_settings (jsonb)', () => {
    expect(sql()).toMatch(/whistle_access_role/);
    expect(sql()).toMatch(/'"compliance"'::jsonb/);
  });

  it('przyjęcie zgłoszenia w 7 dni: ustawienie whistle_ack_days i CHECK zakresu 1-30', () => {
    expect(sql()).toMatch(/whistle_ack_days/);
    expect(sql()).toMatch(/'whistle_ack_days', '7'::jsonb/);
    expect(sql()).toMatch(/BETWEEN 1 AND 30/);
  });

  it('rozszerza listę ról kont o compliance (do wskazania przez admina jako odbiorca zgłoszeń)', () => {
    expect(sql()).toMatch(/DROP CONSTRAINT IF EXISTS user_accounts_role_check/);
    expect(sql()).toMatch(/CHECK \(role IN \('admin', 'approver', 'viewer', 'compliance'\)\)/);
  });

  it('bez em-dash i bez jawnych sekretów w migracji', () => {
    const t = sql();
    expect(t).not.toContain(String.fromCharCode(0x2014));
    expect(t).not.toMatch(/(api[_-]?key|password|secret)\s*[:=]\s*\S{8,}/i);
  });
});
