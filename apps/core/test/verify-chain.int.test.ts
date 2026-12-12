// Wymaga Postgresa (ACOS_TEST_DATABASE_URL). CLI: node dist/audit/verify.js.
import { InMemorySecretStore } from '@acos/crypto';
import { FakeClock } from '@acos/testing';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgAuditSink } from '../src/audit/append.js';
import { AUDIT_KEY_NAME } from '../src/audit/hash.js';
import { verifyChainReport } from '../src/audit/verify.js';
import { createTestDb, type TestDb } from './safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let sink: PgAuditSink;
const actor = { kind: 'human' as const, id: randomUUID() };

beforeAll(async () => {
  db = await createTestDb('t22-verify', true);
  pool = new pg.Pool({ connectionString: db.url, max: 3 });
  const secrets = new InMemorySecretStore();
  await secrets.set(AUDIT_KEY_NAME, randomBytes(32));
  sink = new PgAuditSink({ pool, secrets, clock: new FakeClock(new Date()) });
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('verify-chain', () => {
  it('zwraca {ok:true,length:N}, a po ręcznej modyfikacji ok:false', async () => {
    for (let i = 0; i < 3; i++) await sink.append({ actor, action: `t.${i}` });
    expect(await verifyChainReport(pool)).toEqual({ ok: true, length: 3 });
    await pool.query('ALTER TABLE audit_log DISABLE TRIGGER USER');
    await pool.query(`UPDATE audit_log SET action = 'zmieniona' WHERE seq = 2`);
    const r = await verifyChainReport(pool);
    expect(r.ok).toBe(false);
  });
});
