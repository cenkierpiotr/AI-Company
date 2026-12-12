// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test, polaczenie superuserem). Nie uruchamiane bez Dockera.
import { provisionAppLogin } from '@acos/db';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findRuntimeRoleViolation } from '../src/db-runtime.js';
import { createTestDb, type TestDb } from './safety/pg-helper.js';

let db: TestDb;
let admin: postgres.Sql;
// Role sa globalne w klastrze: unikalna nazwa per przebieg, sprzatana w afterAll.
const USER = `acos_app_t_${randomBytes(4).toString('hex')}`;
const PASS = `p${randomBytes(8).toString('hex')}`;

function appUrl(password = PASS): string {
  const u = new URL(db.url);
  u.username = USER;
  u.password = password;
  return u.toString();
}

beforeAll(async () => {
  db = await createTestDb('provision-app-role-int', true);
  admin = postgres(db.url, { max: 2, onnotice: () => {} });
});
afterAll(async () => {
  await admin.end();
  await db.drop();
  const a = new pg.Client({ connectionString: process.env['ACOS_TEST_DATABASE_URL'] });
  a.on('error', () => {});
  await a.connect();
  try {
    await a.query(`DROP ROLE IF EXISTS ${USER}`);
  } finally {
    await a.end().catch(() => undefined);
  }
});

describe('provisionAppLogin (Postgres)', () => {
  it('tworzy login bez uprawnien administracyjnych, czlonka app_rw; powtorka idempotentna', async () => {
    await provisionAppLogin(admin, USER, PASS);
    await provisionAppLogin(admin, USER, PASS);
    const r = await admin`SELECT rolsuper, rolcreaterole, rolcreatedb, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = ${USER}`;
    expect(r[0]).toMatchObject({ rolsuper: false, rolcreaterole: false, rolcreatedb: false, rolbypassrls: false, rolcanlogin: true });
    const m = await admin`SELECT count(*)::int c FROM pg_auth_members WHERE roleid = 'app_rw'::regrole AND member = ${USER}::regrole`;
    expect(m[0]?.['c']).toBe(1);
  });

  it('zmiana hasla przy ponownym provisioningu (ALTER ROLE): stare haslo przestaje dzialac', async () => {
    const next = `n${randomBytes(8).toString('hex')}`;
    await provisionAppLogin(admin, USER, next);
    const bad = new pg.Client({ connectionString: appUrl() });
    bad.on('error', () => {});
    await expect(bad.connect()).rejects.toThrow();
    const ok = new pg.Client({ connectionString: appUrl(next) });
    await ok.connect();
    await ok.end();
    await provisionAppLogin(admin, USER, PASS);
  });

  it('po polaczeniu jako app: brak naruszen roli, DML dziala, DDL i CREATE ROLE odrzucone', async () => {
    await provisionAppLogin(admin, USER, PASS);
    const c = new pg.Client({ connectionString: appUrl() });
    c.on('error', () => {});
    await c.connect();
    try {
      expect(await findRuntimeRoleViolation(c)).toBeUndefined();
      expect((await c.query('SELECT current_user u')).rows[0].u).toBe(USER);
      await c.query(`INSERT INTO people (kind) VALUES ('human')`);
      await expect(c.query('CREATE TABLE zakazana (id int)')).rejects.toThrow();
      await expect(c.query(`CREATE ROLE zakazana_rola`)).rejects.toThrow();
      await expect(c.query(`CREATE DATABASE zakazana_baza`)).rejects.toThrow();
    } finally {
      await c.end().catch(() => undefined);
    }
  });

  it('uprawnienia app_rw przechodza na login: brak DELETE na tozsamosciach, payroll_runs zatwierdza tylko kolumnami stanu', async () => {
    const q = async (s: string) => ((await admin.unsafe(s))[0] as unknown as { ok: boolean }).ok;
    expect(await q(`SELECT has_table_privilege('${USER}','agent_identities','DELETE') ok`)).toBe(false);
    expect(await q(`SELECT has_table_privilege('${USER}','payroll_runs','DELETE') ok`)).toBe(false);
    expect(await q(`SELECT has_table_privilege('${USER}','payroll_runs','INSERT') ok`)).toBe(true);
    expect(await q(`SELECT has_column_privilege('${USER}','payroll_runs','status','UPDATE') ok`)).toBe(true);
    expect(await q(`SELECT has_column_privilege('${USER}','payroll_runs','created_by','UPDATE') ok`)).toBe(false);
    expect(await q(`SELECT has_table_privilege('${USER}','people','SELECT') ok`)).toBe(true);
  });

  it('odrzuca niepoprawna nazwe roli i puste haslo (bez dotykania bazy)', async () => {
    await expect(provisionAppLogin(admin, 'Bad-Name; DROP', PASS)).rejects.toThrow(/nazwa/i);
    await expect(provisionAppLogin(admin, USER, '')).rejects.toThrow(/haslo/i);
  });

  it('haslo z apostrofem nie lamie skladni (escaping)', async () => {
    const tricky = `a'b"c${randomBytes(4).toString('hex')}`;
    await provisionAppLogin(admin, USER, tricky);
    const c = new pg.Client({ connectionString: appUrl(encodeURIComponent(tricky)) });
    c.on('error', () => {});
    await c.connect();
    await c.end();
    await provisionAppLogin(admin, USER, PASS);
  });
});
