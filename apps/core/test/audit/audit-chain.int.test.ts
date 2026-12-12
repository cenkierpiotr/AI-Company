// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Pokrywa:
// audit-append, audit-verify (ręczny UPDATE superuserem), audit-concurrency (20 równoległych), audit-shred.
import { InMemorySecretStore, SubjectKeys, type Logger } from '@acos/crypto';
import { PgShredLogSink, PgSubjectKeyRepo, PiiVaultRepo, createClient } from '@acos/db';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgAuditSink } from '../../src/audit/append.js';
import { AUDIT_KEY_NAME } from '../../src/audit/hash.js';
import { verifyChain } from '../../src/audit/verify.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

const silent: Logger = { debug() {}, info() {}, warn() {}, error() {} };
let db: TestDb;
let pool: pg.Pool;
let sink: PgAuditSink;
let secrets: InMemorySecretStore;
const actor = { kind: 'human' as const, id: randomUUID() };
const clock = { now: () => new Date(), nowMs: () => Date.now() };

beforeAll(async () => {
  db = await createTestDb('t09-audit', true);
  pool = new pg.Pool({ connectionString: db.url, max: 25 });
  // idle klient puli dostaje 57P01 przy DROP DATABASE ... FORCE: bez handlera to unhandled error
  pool.on('error', () => {});
  secrets = new InMemorySecretStore();
  await secrets.set(AUDIT_KEY_NAME, randomBytes(32));
  await secrets.set('kek-1', randomBytes(32));
  sink = new PgAuditSink({ pool, secrets, clock });
});
afterAll(async () => {
  try {
    await pool.end();
  } finally {
    await db.drop();
  }
});

describe('audit_log w Postgresie', () => {
  it('dopisuje wpis, genesis ma 64 zera, verify przechodzi', async () => {
    await sink.append({ actor, action: 'test.genesis', meta: { task_id: 't1' } });
    const { rows } = await pool.query('SELECT prev_hash, seq FROM audit_log ORDER BY seq LIMIT 1');
    expect(rows[0].prev_hash).toBe('0'.repeat(64));
    expect(await verifyChain(pool)).toMatchObject({ ok: true });
  });

  it('UPDATE, DELETE i TRUNCATE są odrzucane przez trigger także dla superusera', async () => {
    await expect(pool.query(`UPDATE audit_log SET action = 'x'`)).rejects.toThrow(/append-only|niemodyfikowaln/i);
    await expect(pool.query('DELETE FROM audit_log')).rejects.toThrow(/append-only|niemodyfikowaln/i);
    await expect(pool.query('TRUNCATE audit_log')).rejects.toThrow(/append-only|niemodyfikowaln/i);
  });

  it('rola app_rw nie ma UPDATE/DELETE/TRUNCATE na audit_log', async () => {
    const { rows } = await pool.query(
      `SELECT has_table_privilege('app_rw','audit_log','UPDATE') u, has_table_privilege('app_rw','audit_log','DELETE') d,
              has_table_privilege('app_rw','audit_log','TRUNCATE') t, has_table_privilege('app_rw','audit_log','INSERT') i`,
    );
    expect(rows[0]).toEqual({ u: false, d: false, t: false, i: true });
  });

  it('verify wykrywa ręczną modyfikację wiersza wykonaną superuserem z wyłączonym triggerem', async () => {
    await sink.append({ actor, action: 'test.two' });
    await sink.append({ actor, action: 'test.three' });
    const c = await pool.connect();
    try {
      await c.query('ALTER TABLE audit_log DISABLE TRIGGER USER');
      await c.query(`UPDATE audit_log SET action = 'test.podmienione' WHERE action = 'test.two'`);
      await c.query('ALTER TABLE audit_log ENABLE TRIGGER USER');
    } finally {
      c.release();
    }
    expect(await verifyChain(pool)).toMatchObject({ ok: false });
    const c2 = await pool.connect();
    try {
      await c2.query('ALTER TABLE audit_log DISABLE TRIGGER USER');
      await c2.query(`UPDATE audit_log SET action = 'test.two' WHERE action = 'test.podmienione'`);
      await c2.query('ALTER TABLE audit_log ENABLE TRIGGER USER');
    } finally {
      c2.release();
    }
    expect(await verifyChain(pool)).toMatchObject({ ok: true });
  });

  it('20 współbieżnych dopisań daje spójny łańcuch bez luk w seq', async () => {
    const before = (await verifyChain(pool)) as { checked: number };
    await Promise.all(Array.from({ length: 20 }, (_, i) => sink.append({ actor, action: 'test.conc', meta: { count: i } })));
    const res = await verifyChain(pool);
    expect(res).toMatchObject({ ok: true, checked: before.checked + 20 });
    const { rows } = await pool.query('SELECT max(seq)::int m, count(*)::int c FROM audit_log');
    expect(rows[0].m).toBe(rows[0].c);
  });

  it('shredding osoby nie psuje weryfikacji łańcucha', async () => {
    const sql = createClient(db.url);
    try {
      const keys = new SubjectKeys({
        secrets, repo: new PgSubjectKeyRepo(sql), shredLog: new PgShredLogSink(sql), logger: silent, now: () => new Date(),
      });
      const vault = new PiiVaultRepo(sql, keys);
      const subject = randomUUID();
      const { id } = await vault.write(subject, 'email', 'jan@example.com');
      await sink.append({ actor, action: 'test.pii', piiRef: id, payload: { email: 'jan@example.com' } });
      expect(await verifyChain(pool)).toMatchObject({ ok: true });
      await keys.shred(subject);
      await expect(vault.read(id)).rejects.toThrow();
      expect(await verifyChain(pool)).toMatchObject({ ok: true });
      const { rows } = await pool.query('SELECT count(*)::int c FROM audit_log WHERE pii_ref = $1', [id]);
      expect(rows[0].c).toBe(1);
    } finally {
      await sql.end();
    }
  });
});
