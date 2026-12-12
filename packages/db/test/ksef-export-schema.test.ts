import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const sql = (): string => readFileSync(join(DEFAULT_DIR, '0154_ksef_export.sql'), 'utf8');

describe('migracja 0154_ksef_export (H-01)', () => {
  it('istnieje', () => {
    expect(listMigrationFiles()).toContain('0154_ksef_export.sql');
  });
  it('faktury idempotentne po numerze KSeF, tresc jako bytea', () => {
    expect(sql()).toMatch(/ksef_number\s+text PRIMARY KEY/);
    expect(sql()).toMatch(/xml\s+bytea NOT NULL/);
  });
  it('uruchomienia: statusy, okno dat i HWM po udanych', () => {
    expect(sql()).toMatch(/CHECK \(status IN \('running', 'ok', 'failed'\)\)/);
    expect(sql()).toMatch(/window_to > window_from/);
    expect(sql()).toMatch(/WHERE status = 'ok'/);
  });
  it('uprawnienia: faktury tylko SELECT/INSERT, runs UPDATE tylko wynik', () => {
    expect(sql()).toMatch(/GRANT SELECT, INSERT ON ksef_export_invoices TO app_rw/);
    expect(sql()).toMatch(/GRANT UPDATE \(status, exports, fetched, imported, duplicates, error_code, finished_at\) ON ksef_export_runs/);
  });
});

describe('migracja 0159_ksef_export_one_running (T-01)', () => {
  const sql159 = (): string => readFileSync(join(DEFAULT_DIR, '0159_ksef_export_one_running.sql'), 'utf8');
  it('unikalny indeks czesciowy dla biegu running, 0154 bez zmian', () => {
    expect(listMigrationFiles()).toContain('0159_ksef_export_one_running.sql');
    expect(sql159()).toMatch(/CREATE UNIQUE INDEX ksef_export_runs_one_running_idx ON ksef_export_runs \(\(true\)\) WHERE status = 'running'/);
  });
  it('przed indeksem zamyka nadmiarowe biegi running', () => {
    expect(sql159().indexOf('UPDATE ksef_export_runs')).toBeLessThan(sql159().indexOf('CREATE UNIQUE INDEX'));
  });
});
