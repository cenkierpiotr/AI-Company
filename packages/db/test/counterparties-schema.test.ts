import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

describe('migracja 0044_counterparties (M3-T03, strukturalnie)', () => {
  const sql = (): string => readFileSync(join(DEFAULT_DIR, '0044_counterparties.sql'), 'utf8');

  it('plik istnieje, numer unikalny', () => {
    const files = listMigrationFiles();
    expect(files).toContain('0044_counterparties.sql');
    const nums = files.map((f) => f.slice(0, 4));
    expect(new Set(nums).size).toBe(nums.length);
  });

  it('NIP tylko jako hash UNIQUE, checked_at dla cache TTL, status z CHECK', () => {
    const base = readFileSync(join(DEFAULT_DIR, '0043_p2p_invoices.sql'), 'utf8');
    expect(base).toMatch(/nip_hash\s+text UNIQUE CHECK \(nip_hash IS NULL OR nip_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
    expect(base).toMatch(/checked_at\s+timestamptz/);
    expect(base).toMatch(/status IN \('ok', 'blocked', 'needs_attention'\)/);
    expect(sql()).not.toMatch(/CREATE TABLE counterparties/);
  });

  it('domyslne progi platnosci w instance_settings (15 000 PLN w groszach)', () => {
    expect(sql()).toMatch(/whitelist_threshold_minor": 1500000/);
    expect(sql()).toMatch(/ON CONFLICT \(key\) DO NOTHING/);
  });

  it('brak em-dash', () => {
    expect(sql()).not.toMatch(/—/);
  });
});
