import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny migracji 0027_chatops.sql (bez Postgresa).
const FILE = '0027_chatops.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8').replace(/\s+/g, ' ');

describe('migracja 0027_chatops (strukturalnie)', () => {
  it('istnieje i jest jedyna z numerem 0027', () => {
    const names = listMigrationFiles().map((f) => f.split('/').pop() ?? f);
    expect(names.filter((n) => n.startsWith('0027_'))).toEqual([FILE]);
  });

  it('push_subscriptions: osoba, endpoint unikalny, klucze jsonb', () => {
    const s = sql();
    expect(s).toMatch(/CREATE TABLE push_subscriptions/i);
    expect(s).toMatch(/person_id uuid NOT NULL REFERENCES people \(id\)/i);
    expect(s).toMatch(/keys jsonb NOT NULL/i);
    expect(s).toMatch(/UNIQUE \(endpoint\)/i);
  });

  it('approval_codes: tylko hashe hex, powiazanie z pozycja inboxu, wygasanie i jednorazowosc', () => {
    const s = sql();
    expect(s).toMatch(/CREATE TABLE approval_codes/i);
    expect(s).toMatch(/code_hash text PRIMARY KEY CHECK \(code_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/i);
    expect(s).toMatch(/payload_hash text NOT NULL CHECK \(payload_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/i);
    expect(s).toMatch(/inbox_item_id uuid NOT NULL REFERENCES approvals \(id\)/i);
    expect(s).toMatch(/expires_at timestamptz NOT NULL/i);
    expect(s).toMatch(/used_at timestamptz/i);
  });

  it('webauthn_credentials: klucz publiczny jako bytea', () => {
    expect(sql()).toMatch(/public_key bytea NOT NULL/i);
  });

  it('approval_codes nie ma DELETE dla app_rw, a kody nie przechowuja jawnej wartosci', () => {
    const s = sql();
    expect(s).toMatch(/GRANT SELECT, INSERT, UPDATE ON approval_codes TO app_rw/i);
    expect(s).not.toMatch(/ON approval_codes TO app_rw[^;]*DELETE/i);
    expect(s).not.toMatch(/\bcode text\b/i);
  });
});
