import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const files = ['0141_payments_exec.sql', '0142_ksef_submissions.sql', '0143_mcp_clients.sql'];
const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');

describe('migracje M6 T02-T04 (strukturalnie)', () => {
  it('pliki istnieja, numery unikalne', () => {
    const all = listMigrationFiles();
    for (const f of files) expect(all).toContain(f);
    const nums = all.map((f) => f.slice(0, 4));
    expect(new Set(nums).size).toBe(nums.length);
  });
  it('brak em-dash i brak DELETE w grantach', () => {
    for (const f of files) {
      expect(read(f)).not.toContain('—');
      expect(read(f)).not.toMatch(/GRANT[^;]*DELETE/);
    }
  });
  it('mcp: tylko readOnly, hash 64 hex, odcisk certyfikatu unikalny', () => {
    const sql = read('0143_mcp_clients.sql');
    expect(sql).toMatch(/read_only\s+boolean NOT NULL DEFAULT true CHECK \(read_only\)/);
    expect(sql).toMatch(/definition_hash text NOT NULL CHECK \(definition_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
    expect(sql).toMatch(/UNIQUE \(cert_fingerprint\)/);
  });
  it('audyt MCP tylko SELECT/INSERT', () => {
    expect(read('0143_mcp_clients.sql')).toMatch(/GRANT SELECT, INSERT ON mcp_call_audit/);
  });
});
