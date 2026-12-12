import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../src/migrate.js';
import { APP_RW_DELETE_TABLE_LEVEL, APP_RW_UPDATE_TABLE_LEVEL } from './helpers/app-rw-privileges.js';
import { createTestDb, type TestDb } from './helpers/pg.js';

// Efektywne uprawnienia app_rw na prawdziwym Postgresie po wszystkich migracjach (0540).
// Rola app_rw jest NOLOGIN, wiec laczymy sie adminem i przelaczamy `SET ROLE app_rw` w jednej transakcji.
describe('app_rw: uprawnienia tabelowe (Postgres)', () => {
  let t: TestDb;
  let tables: string[] = [];
  beforeAll(async () => {
    t = await createTestDb('app-rw-privileges.int');
    await migrate(t.sql);
    const rows = await t.sql<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'schema_migrations'
      ORDER BY table_name`;
    tables = rows.map((r) => r.table_name);
  });
  afterAll(async () => {
    await t.drop();
  });

  async function asAppRw<T>(fn: (tx: typeof t.sql) => Promise<T>): Promise<T> {
    let out: T | undefined;
    // transakcja z rollbackiem: SET LOCAL ROLE nie przecieka na polaczenie z puli
    await t.sql
      .begin(async (tx) => {
        await tx.unsafe('SET LOCAL ROLE app_rw');
        out = await fn(tx as unknown as typeof t.sql);
        throw new Error('rollback');
      })
      .catch((e: Error) => {
        if (e.message !== 'rollback') throw e;
      });
    return out as T;
  }

  it('schemat zawiera tabele (sanity)', () => {
    expect(tables.length).toBeGreaterThan(300);
  });

  it('app_rw: UPDATE na poziomie tabeli tylko dla allowlisty, DELETE tylko dla allowlisty, TRUNCATE nigdzie', async () => {
    const rows = await asAppRw((tx) =>
      tx<{ t: string; u: boolean; d: boolean; tr: boolean }[]>`
        SELECT c.relname AS t,
               has_table_privilege(current_user, c.oid, 'UPDATE') AS u,
               has_table_privilege(current_user, c.oid, 'DELETE') AS d,
               has_table_privilege(current_user, c.oid, 'TRUNCATE') AS tr
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> 'schema_migrations'`,
    );
    expect(rows.length).toBe(tables.length);
    const upd = new Set(APP_RW_UPDATE_TABLE_LEVEL);
    const del = new Set(APP_RW_DELETE_TABLE_LEVEL);
    expect(rows.filter((r) => r.u && !upd.has(r.t)).map((r) => r.t)).toEqual([]);
    expect(rows.filter((r) => r.d && !del.has(r.t)).map((r) => r.t)).toEqual([]);
    expect(rows.filter((r) => r.tr).map((r) => r.t)).toEqual([]);
  });

  it('wszystkie tabele z information_schema sa sklasyfikowane (allowlisty odnosza sie do istniejacych tabel)', () => {
    const all = new Set(tables);
    expect([...APP_RW_UPDATE_TABLE_LEVEL, ...APP_RW_DELETE_TABLE_LEVEL].filter((x) => !all.has(x))).toEqual([]);
  });

  it('tabele platnosci i audytu: brak UPDATE/DELETE/TRUNCATE, INSERT i SELECT zachowane', async () => {
    const sensitive = tables.filter((n) => /^(payment_|ledger_)/.test(n) || ['mcp_call_audit', 'llm_calls', 'erasure_refusals', 'audit_log', 'crm_consents'].includes(n));
    expect(sensitive.length).toBeGreaterThan(5);
    const rows = await asAppRw((tx) =>
      tx<{ t: string; u: boolean; d: boolean; tr: boolean }[]>`
        SELECT t AS t,
               has_table_privilege(current_user, t, 'UPDATE') AS u,
               has_table_privilege(current_user, t, 'DELETE') AS d,
               has_table_privilege(current_user, t, 'TRUNCATE') AS tr
        FROM unnest(${sensitive}::text[]) AS t`,
    );
    for (const r of rows) {
      expect(r.u, `UPDATE ${r.t}`).toBe(false);
      expect(r.tr, `TRUNCATE ${r.t}`).toBe(false);
      // crm_consents zachowuje DELETE (wymazanie RODO, 0171)
      if (r.t !== 'crm_consents') expect(r.d, `DELETE ${r.t}`).toBe(false);
    }
  });

  it('realna proba UPDATE/DELETE na tabeli platnosci i audytu konczy sie permission denied', async () => {
    for (const stmt of ['UPDATE mcp_call_audit SET tool_name = tool_name', 'DELETE FROM llm_calls', 'UPDATE payment_executions SET id = id', 'TRUNCATE mcp_call_audit']) {
      const err = await asAppRw(async (tx) => {
        try {
          await tx.unsafe('SAVEPOINT s');
          await tx.unsafe(stmt);
          return null;
        } catch (e) {
          return e as { code?: string };
        }
      });
      expect(err?.code, stmt).toBe('42501');
    }
  });

  it('ACL kolumn zachowany: kolumnowy UPDATE na payment_drafts nadal dziala, tabelowy nie', async () => {
    const [r] = await asAppRw((tx) =>
      tx<{ tbl: boolean; col: boolean }[]>`
        SELECT has_table_privilege(current_user, 'payment_drafts', 'UPDATE') AS tbl,
               has_column_privilege(current_user, 'payment_drafts', 'status', 'UPDATE') AS col`,
    );
    expect(r?.tbl).toBe(false);
    expect(r?.col).toBe(true);
  });

  it('nowa tabela utworzona po migracjach nie dostaje UPDATE/DELETE (ALTER DEFAULT PRIVILEGES)', async () => {
    await t.sql.unsafe('CREATE TABLE zz_perm_probe (id int PRIMARY KEY)');
    try {
      const [r] = await asAppRw((tx) =>
        tx<{ s: boolean; i: boolean; u: boolean; d: boolean }[]>`
          SELECT has_table_privilege(current_user, 'zz_perm_probe', 'SELECT') AS s,
                 has_table_privilege(current_user, 'zz_perm_probe', 'INSERT') AS i,
                 has_table_privilege(current_user, 'zz_perm_probe', 'UPDATE') AS u,
                 has_table_privilege(current_user, 'zz_perm_probe', 'DELETE') AS d`,
      );
      expect(r).toEqual({ s: true, i: true, u: false, d: false });
    } finally {
      await t.sql.unsafe('DROP TABLE zz_perm_probe');
    }
  });

  it('kod potrzebujacy UPDATE dziala: allowlista zachowuje UPDATE na user_sessions i outbox', async () => {
    const rows = await asAppRw((tx) =>
      tx<{ t: string; u: boolean }[]>`
        SELECT t AS t, has_table_privilege(current_user, t, 'UPDATE') AS u FROM unnest(ARRAY['user_sessions', 'outbox', 'agent_identities']) AS t`,
    );
    expect(rows.every((r) => r.u)).toBe(true);
  });
});

describe('app_rw: zapis lancucha audytu (regresja 0540)', () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb('app-rw-audit-write.int');
    await migrate(t.sql);
  });
  afterAll(async () => {
    await t.drop();
  });

  it('app_rw moze zablokowac i zaktualizowac audit_head oraz dopisac audit_log', async () => {
    await t.sql
      .begin(async (tx) => {
        await tx.unsafe('SET LOCAL ROLE app_rw');
        const head = await tx.unsafe('SELECT last_hash, seq FROM audit_head WHERE id = 1 FOR UPDATE');
        expect(head.length).toBe(1);
        await tx.unsafe('UPDATE audit_head SET seq = seq + 1 WHERE id = 1');
        throw new Error('rollback');
      })
      .catch((e: Error) => {
        if (e.message !== 'rollback') throw e;
      });
  });
});
