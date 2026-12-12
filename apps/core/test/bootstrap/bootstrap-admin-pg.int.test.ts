// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bootstrapAdmin } from '../../src/bootstrap/admin.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
const hash = async (p: string) => `hash:${p}`;
const SYS = 'bootstrap-cli';

beforeAll(async () => {
  db = await createTestDb('bootstrap-admin-int', true);
  pool = new pg.Pool({ connectionString: db.url, max: 8 });
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});
beforeEach(async () => {
  await pool.query('DELETE FROM user_accounts');
});

const admins = async () => (await pool.query(`SELECT count(*)::int c FROM user_accounts WHERE role = 'admin' AND is_active`)).rows[0].c as number;
const peopleCount = async () => (await pool.query('SELECT count(*)::int c FROM people')).rows[0].c as number;

describe('bootstrapAdmin (Postgres)', () => {
  it('pusta baza: tworzy osobe human i konto admin, haslo generowane, wpis audytu', async () => {
    const audit = new FakeAuditSink();
    const r = await bootstrapAdmin({ pool, audit, hash }, { login: 'admin.pierwszy', systemActorId: SYS });
    expect(r.status).toBe('created');
    if (r.status !== 'created') return;
    expect(r.generatedPassword).toBeTruthy();
    const acc = await pool.query('SELECT login, role, is_active, person_kind, password_hash FROM user_accounts WHERE id = $1', [r.accountId]);
    expect(acc.rows[0]).toMatchObject({ login: 'admin.pierwszy', role: 'admin', is_active: true, person_kind: 'human', password_hash: `hash:${r.generatedPassword}` });
    expect(audit.entries.map((e) => e.action)).toEqual(['auth.bootstrap_admin_created']);
  });

  it('jawne haslo nie jest zwracane, ponowne uruchomienie jest idempotentne (exists, bez zmian)', async () => {
    const audit = new FakeAuditSink();
    const a = await bootstrapAdmin({ pool, audit, hash }, { login: 'admin.jeden', password: `t${'x'.repeat(14)}`, systemActorId: SYS });
    expect(a).not.toHaveProperty('generatedPassword');
    const people = await peopleCount();
    const b = await bootstrapAdmin({ pool, audit, hash }, { login: 'admin.drugi', systemActorId: SYS });
    expect(b).toEqual({ status: 'exists', adminCount: 1 });
    expect(await admins()).toBe(1);
    expect(await peopleCount()).toBe(people);
    expect(audit.entries).toHaveLength(1);
  });

  it('wyscig: rownolegle uruchomienia tworza dokladnie jednego admina (blokada doradcza)', async () => {
    const audit = new FakeAuditSink();
    const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => bootstrapAdmin({ pool, audit, hash }, { login: `admin.race${i}`, systemActorId: SYS })));
    expect(rs.filter((r) => r.status === 'created')).toHaveLength(1);
    expect(rs.filter((r) => r.status === 'exists')).toHaveLength(5);
    expect(await admins()).toBe(1);
    expect(audit.entries).toHaveLength(1);
  });

  it('login zajety przez konto bez roli admin: blad i pelny rollback (brak osieroconej osoby)', async () => {
    const p = await pool.query(`INSERT INTO people (kind) VALUES ('human') RETURNING id`);
    await pool.query(`INSERT INTO user_accounts (person_id, person_kind, login, role, password_hash) VALUES ($1, 'human', 'zajety', 'viewer', 'x')`, [p.rows[0].id]);
    const people = await peopleCount();
    await expect(bootstrapAdmin({ pool, audit: new FakeAuditSink(), hash }, { login: 'zajety', systemActorId: SYS })).rejects.toThrow(/zajety/);
    expect(await peopleCount()).toBe(people);
    expect(await admins()).toBe(0);
  });

  it('blad audytu cofa tworzenie admina (ta sama transakcja)', async () => {
    const failing = {
      append: async () => {
        throw new Error('audyt padl');
      },
    };
    const people = await peopleCount();
    await expect(bootstrapAdmin({ pool, audit: failing, hash }, { login: 'admin.audyt', systemActorId: SYS })).rejects.toThrow('audyt padl');
    expect(await admins()).toBe(0);
    expect(await peopleCount()).toBe(people);
  });

  it('nieaktywny admin nie blokuje bootstrapu', async () => {
    await bootstrapAdmin({ pool, audit: new FakeAuditSink(), hash }, { login: 'admin.stary', systemActorId: SYS });
    await pool.query('UPDATE user_accounts SET is_active = false');
    const r = await bootstrapAdmin({ pool, audit: new FakeAuditSink(), hash }, { login: 'admin.nowy', systemActorId: SYS });
    expect(r.status).toBe('created');
  });
});
