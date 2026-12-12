import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny migracji 0025_internal_comm.sql (bez Postgresa).
const FILE = '0025_internal_comm.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8').replace(/--.*$/gm, '').replace(/\s+/g, ' ');

describe('migracja 0025_internal_comm (strukturalnie)', () => {
  it('istnieje i jest jedyna z numerem 0025', () => {
    const names = listMigrationFiles().map((f) => f.split('/').pop() ?? f);
    expect(names.filter((n) => n.startsWith('0025_'))).toEqual([FILE]);
  });

  it('tworzy tylko internal_threads i thread_participants (bez rownoleglej tabeli wiadomosci)', () => {
    const s = sql();
    expect(s).toMatch(/CREATE TABLE internal_threads/i);
    expect(s).toMatch(/CREATE TABLE thread_participants/i);
    expect(s).not.toMatch(/CREATE TABLE (internal_)?messages/i);
    expect(s).not.toMatch(/CREATE TABLE internal_messages/i);
  });

  it('rodowod wiadomosci: glebokosc 0..5, taint z CHECK, bez kolumn z trescia', () => {
    const s = sql();
    expect(s).toMatch(/CREATE TABLE internal_message_lineage/i);
    expect(s).toMatch(/depth int NOT NULL CHECK \(depth BETWEEN 0 AND 5\)/i);
    expect(s).toMatch(/taint text NOT NULL CHECK \(taint IN \('trusted', 'internal', 'untrusted'\)\)/i);
    expect(s).not.toMatch(/\b(body|content|text|payload)\b\s+(text|jsonb)/i);
    expect(s).toMatch(/GRANT SELECT, INSERT ON internal_message_lineage TO app_rw/i);
  });

  it('watek ma status z CHECK i spojny stan wstrzymania', () => {
    const s = sql();
    expect(s).toMatch(/status text NOT NULL DEFAULT 'open' CHECK \(status IN \('open', 'paused', 'closed'\)\)/i);
    expect(s).toMatch(/internal_threads_paused_consistent/i);
  });

  it('uczestnik: rodzaj human|agent i klucz glowny po (watek, rodzaj, id)', () => {
    const s = sql();
    expect(s).toMatch(/participant_kind text NOT NULL CHECK \(participant_kind IN \('human', 'agent'\)\)/i);
    expect(s).toMatch(/PRIMARY KEY \(thread_id, participant_kind, participant_id\)/i);
  });

  it('dodaje tasks.thread_id i ustawienie max_causation_depth 1..5 (domyslnie 5)', () => {
    const s = sql();
    expect(s).toMatch(/ALTER TABLE tasks ADD COLUMN thread_id uuid REFERENCES internal_threads \(id\)/i);
    expect(s).toMatch(/'max_causation_depth', '5'::jsonb/i);
    expect(s).toMatch(/BETWEEN 1 AND 5/i);
  });

  it('prawa app_rw bez DELETE', () => {
    const s = sql();
    expect(s).toMatch(/GRANT SELECT, INSERT, UPDATE ON internal_threads, thread_participants TO app_rw/i);
    expect(s).not.toMatch(/GRANT[^;]*DELETE/i);
  });
});
