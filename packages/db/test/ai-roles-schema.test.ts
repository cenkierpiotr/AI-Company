import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny migracji 0140_ai_hr_ceo_roles.sql (bez Postgresa).
const FILE = '0140_ai_hr_ceo_roles.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8').replace(/--[^\n]*/g, '').replace(/\s+/g, ' ');
const PERSONAL = ['people', 'team_members', 'teams', 'pii_vault', 'data_subjects', 'subject_keys', 'shred_log', 'user_accounts'];

describe('migracja 0140_ai_hr_ceo_roles (strukturalnie)', () => {
  it('istnieje i jest jedyna z numerem 0140', () => {
    const names = listMigrationFiles().map((f) => f.split('/').pop() ?? f);
    expect(names.filter((n) => n.startsWith('0140_'))).toEqual([FILE]);
  });

  it('role sa NOLOGIN, bez uprawnien administracyjnych i bez dziedziczenia', () => {
    const s = sql();
    for (const r of ['acos_ai_hr', 'acos_ai_ceo']) {
      expect(s).toMatch(new RegExp(`CREATE ROLE ${r} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`, 'i'));
    }
    expect(s).not.toMatch(/PASSWORD/i);
    expect(s).not.toMatch(/GRANT\s+app_rw/i);
  });

  it('odbiera wszystko na tabelach osobowych obu rolom', () => {
    const m = /REVOKE ALL ON ([a-z_, ]+) FROM acos_ai_hr, acos_ai_ceo/i.exec(sql());
    expect(m).not.toBeNull();
    const revoked = (m?.[1] ?? '').split(',').map((t) => t.trim());
    for (const t of PERSONAL) expect(revoked).toContain(t);
  });

  it('nadaje wylacznie SELECT i nigdy na tabelach osobowych', () => {
    const grants = [...sql().matchAll(/GRANT ([A-Z]+) ON ([a-z_, ]+) TO (acos_ai_[a-z_, ]+);/g)];
    expect(grants.length).toBeGreaterThan(0);
    for (const g of grants) {
      expect(g[1]).toBe('SELECT');
      for (const t of (g[2] ?? '').split(',').map((x) => x.trim())) expect(PERSONAL).not.toContain(t);
    }
  });

  it('AI HR nie czyta metryk kosztow (tylko AI CEO)', () => {
    expect(sql()).toMatch(/GRANT SELECT ON process_metrics TO acos_ai_ceo;/i);
  });
});
