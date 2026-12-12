import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { APP_RW_APPEND_ONLY, APP_RW_DELETE_TABLE_LEVEL, APP_RW_UPDATE_TABLE_LEVEL } from './helpers/app-rw-privileges.js';

// Klasyfikacja tabel (migracja 0540). Test pada, gdy ktorakolwiek migracja doda tabele bez wpisu na liscie.
// Faktyczne uprawnienia sprawdza app-rw-privileges.int.test.ts na prawdziwym Postgresie.
const MIG = '0540_app_rw_least_privilege.sql';

function migrationTables(): string[] {
  const tables = new Set<string>();
  for (const f of listMigrationFiles()) {
    const name = f.split('/').pop() ?? f;
    const text = readFileSync(join(DEFAULT_DIR, name), 'utf8');
    for (const m of text.matchAll(/^\s*(CREATE TABLE(?: IF NOT EXISTS)?|DROP TABLE(?: IF EXISTS)?)\s+(?:public\.)?"?([a-z_0-9]+)"?/gim)) {
      if (/^CREATE/i.test(m[1] ?? '')) tables.add(m[2] ?? '');
      else tables.delete(m[2] ?? '');
    }
  }
  return [...tables].sort();
}

function sqlArray(text: string, variable: string): string[] {
  const m = new RegExp(`${variable} text\\[\\] := ARRAY\\[([^\\]]*)\\]`).exec(text);
  if (!m) throw new Error(`brak tablicy ${variable} w ${MIG}`);
  return [...(m[1] ?? '').matchAll(/'([a-z_0-9]+)'/g)].map((x) => x[1] ?? '');
}

describe('klasyfikacja tabel dla app_rw (0540)', () => {
  const classified = new Set([...APP_RW_UPDATE_TABLE_LEVEL, ...APP_RW_DELETE_TABLE_LEVEL, ...APP_RW_APPEND_ONLY]);

  it('kazda tabela z migracji ma klasyfikacje (nowa tabela bez wpisu = blad)', () => {
    const missing = migrationTables().filter((t) => !classified.has(t));
    expect(missing, `Tabele bez klasyfikacji w test/helpers/app-rw-privileges.ts: ${missing.join(', ')}`).toEqual([]);
  });

  it('listy nie zawieraja tabel nieistniejacych w migracjach', () => {
    const real = new Set(migrationTables());
    const ghosts = [...classified].filter((t) => !real.has(t));
    expect(ghosts).toEqual([]);
  });

  it('lista append-only jest rozlaczna z listami wyjatkow', () => {
    const exc = new Set([...APP_RW_UPDATE_TABLE_LEVEL, ...APP_RW_DELETE_TABLE_LEVEL]);
    expect(APP_RW_APPEND_ONLY.filter((t) => exc.has(t))).toEqual([]);
  });

  it('tabele platnosci, audytu i finansow sa append-only lub tylko kolumnowe (nie na listach wyjatkow)', () => {
    const exc = new Set([...APP_RW_UPDATE_TABLE_LEVEL, ...APP_RW_DELETE_TABLE_LEVEL]);
    // audit_head i audit_anchors musza miec UPDATE: zapis lancucha audytu (append.ts, anchor.ts), chroni je trigger guard
    const sensitive = [...classified].filter((t) => !['audit_head', 'audit_anchors'].includes(t) && /^(payment_|ledger_|payroll_|audit_)/.test(t) || ['mcp_call_audit', 'llm_calls', 'erasure_refusals'].includes(t));
    expect(sensitive.length).toBeGreaterThan(5);
    // jedyny dopuszczony wyjatek: payroll_timesheets (DELETE, jawnie z 0451)
    expect(sensitive.filter((t) => exc.has(t) && t !== 'payroll_timesheets')).toEqual([]);
  });

  it('tablice w migracji 0540 sa zgodne z listami wyjatkow w TS', () => {
    const text = readFileSync(join(DEFAULT_DIR, MIG), 'utf8');
    expect(sqlArray(text, 'keep_update')).toEqual([...APP_RW_UPDATE_TABLE_LEVEL]);
    expect(sqlArray(text, 'keep_delete')).toEqual([...APP_RW_DELETE_TABLE_LEVEL]);
  });

  it('migracja ustawia domyslne uprawnienia bez UPDATE/DELETE dla nowych tabel', () => {
    const text = readFileSync(join(DEFAULT_DIR, MIG), 'utf8');
    expect(text).toMatch(/ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE UPDATE, DELETE, TRUNCATE ON TABLES FROM app_rw/);
  });
});
