import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

describe('migracja 0040_connector_settings (M3-T01)', () => {
  const file = () => listMigrationFiles().find((f) => f.startsWith('0040_'));
  const sql = () => readFileSync(join(DEFAULT_DIR, file()!), 'utf8');

  it('istnieje pod numerem 0040 (0039 zarezerwowany dla H2)', () => {
    expect(file()).toBe('0040_connector_settings.sql');
  });

  it('tabela ma wymagane kolumny i domyslny tryb draft', () => {
    expect(sql()).toMatch(/CREATE TABLE connector_settings/);
    for (const c of ['connector', 'direction', 'mode', 'changed_by', 'changed_at', 'reason_code']) {
      expect(sql()).toMatch(new RegExp(`\\b${c}\\b`));
    }
    expect(sql()).toMatch(/mode\s+text NOT NULL DEFAULT 'draft'/);
  });

  it('CHECK wymusza pary direction/mode (in tylko read, out tylko draft lub execute)', () => {
    expect(sql()).toMatch(/direction = 'in' AND mode = 'read'/);
    expect(sql()).toMatch(/direction = 'out' AND mode IN \('draft', 'execute'\)/);
  });

  it('powod jest kodem technicznym (bez wolnego tekstu z PII)', () => {
    expect(sql()).toMatch(/reason_code\s+text[^,]*CHECK \(reason_code ~ '\^\[a-z0-9_\]\{1,64\}\$'\)/);
  });

  it('zmiana ustawien jest audytowana: brak DELETE, tylko SELECT/INSERT/UPDATE dla app_rw', () => {
    expect(sql()).toMatch(/GRANT SELECT, INSERT, UPDATE ON connector_settings TO app_rw/);
    expect(sql()).not.toMatch(/GRANT[^;]*DELETE/);
  });
});
