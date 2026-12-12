import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const FILE = '0045_p2p_deadlines.sql';

describe('migracja 0045_p2p_deadlines (strukturalnie)', () => {
  const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8');

  it('plik istnieje, numer unikalny, po 0042', () => {
    const files = listMigrationFiles();
    expect(files).toContain(FILE);
    expect(files.indexOf(FILE)).toBeGreaterThan(files.indexOf('0042_mcp_pins.sql'));
    const nums = files.map((f) => f.slice(0, 4));
    expect(new Set(nums).size).toBe(nums.length);
  });

  it('rozszerza statutory_deadlines o rodzaje faktury i alarmy wyprzedzajace', () => {
    expect(sql()).toMatch(/ALTER COLUMN incident_id DROP NOT NULL/);
    expect(sql()).toMatch(/'payment_due', 'mpp', 'correction'/);
    expect(sql()).toMatch(/alert_offset_days integer NOT NULL DEFAULT 0/);
    expect(sql()).toMatch(/num_nonnulls\(incident_id, invoice_id\) = 1/);
  });

  it('nie dodaje kolumn tekstowych (allowlist bez zmian)', () => {
    expect(sql()).not.toMatch(/\b(text|varchar)\b[^;]*NOT NULL,?\s*$/m);
    expect(sql()).not.toMatch(/ADD COLUMN \w+ (text|varchar)/);
  });

  it('brak em-dash', () => {
    expect(sql()).not.toMatch(/—/);
  });
});
