import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const sql = (): string => readFileSync(join(DEFAULT_DIR, '0155_erp_import.sql'), 'utf8');

describe('migracja 0155_erp_import (I-03)', () => {
  it('istnieje', () => {
    expect(listMigrationFiles()).toContain('0155_erp_import.sql');
  });
  it('dokumenty idempotentne po kluczu provider:kind:externalId, tresc jako jsonb', () => {
    expect(sql()).toMatch(/external_key text PRIMARY KEY/);
    expect(sql()).toMatch(/payload\s+jsonb NOT NULL/);
  });
  it('uruchomienia: statusy i HWM po udanych', () => {
    expect(sql()).toMatch(/CHECK \(status IN \('running', 'ok', 'partial', 'failed'\)\)/);
    expect(sql()).toMatch(/WHERE status = 'ok'/);
  });
  it('uprawnienia: dokumenty tylko SELECT/INSERT, runs UPDATE tylko wynik', () => {
    expect(sql()).toMatch(/GRANT SELECT, INSERT ON erp_import_documents TO app_rw/);
    expect(sql()).toMatch(/GRANT UPDATE \(status, fetched, imported, duplicates, failures, retries, error_code, finished_at\) ON erp_import_runs/);
  });
  it('kazda kolumna tekstowa jest na allowliscie z CHECK', () => {
    const cols = ['erp_import_runs.status', 'erp_import_runs.provider', 'erp_import_runs.error_code', 'erp_import_documents.external_key', 'erp_import_documents.provider', 'erp_import_documents.kind'];
    for (const c of cols) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
    const textCols = [...sql().matchAll(/^\s+(\w+)\s+text\b/gm)].map((m) => m[1]);
    expect(textCols.sort()).toEqual(['error_code', 'external_key', 'kind', 'provider', 'provider', 'status']);
  });
});

describe('migracja 0158_erp_import_claims (P-03)', () => {
  const sql158 = (): string => readFileSync(join(DEFAULT_DIR, '0158_erp_import_claims.sql'), 'utf8');
  it('istnieje, klucz PRIMARY KEY z CHECK, uprawnienia bez UPDATE klucza', () => {
    expect(listMigrationFiles()).toContain('0158_erp_import_claims.sql');
    expect(sql158()).toMatch(/external_key text PRIMARY KEY CHECK/);
    expect(sql158()).toMatch(/GRANT UPDATE \(claimed_at\) ON erp_import_claims TO app_rw/);
  });
});

describe('migracja 0160_erp_import_quarantine (ADR-0022, W46)', () => {
  const sql160 = (): string => readFileSync(join(DEFAULT_DIR, '0160_erp_import_quarantine.sql'), 'utf8');
  it('istnieje, klucz PRIMARY KEY z CHECK, statusy kwarantanny, licznik quarantined w biegach', () => {
    expect(listMigrationFiles()).toContain('0160_erp_import_quarantine.sql');
    expect(sql160()).toMatch(/external_key\s+text PRIMARY KEY CHECK/);
    expect(sql160()).toMatch(/CHECK \(status IN \('quarantined', 'released', 'rejected', 'resolved'\)\)/);
    expect(sql160()).toMatch(/ALTER TABLE erp_import_runs ADD COLUMN quarantined integer NOT NULL DEFAULT 0/);
  });
  it('uprawnienia: SELECT/INSERT, UPDATE tylko kolumn decyzji i licznikow, bez DELETE', () => {
    expect(sql160()).toMatch(/GRANT SELECT, INSERT ON erp_import_quarantine TO app_rw/);
    expect(sql160()).toMatch(/GRANT UPDATE \(status, reason_code, attempts, run_id, run_since, last_seen_at, decided_by, decided_at\) ON erp_import_quarantine/);
    expect(sql160()).not.toMatch(/DELETE ON erp_import_quarantine/);
  });
  it('kazda kolumna tekstowa jest na allowliscie z CHECK', () => {
    const textCols = [...sql160().matchAll(/^\s+(\w+)\s+text\b/gm)].map((m) => m[1]);
    expect(textCols.sort()).toEqual(['external_key', 'kind', 'provider', 'reason_code', 'status']);
    for (const c of textCols) expect(ALLOWED_TEXT_COLUMNS).toContain(`erp_import_quarantine.${c}`);
  });
});
