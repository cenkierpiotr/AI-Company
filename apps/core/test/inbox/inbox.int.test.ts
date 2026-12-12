// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { InMemorySecretStore } from '@acos/crypto';
import { randomBytes, randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgAuditSink } from '../../src/audit/append.js';
import { AUDIT_KEY_NAME } from '../../src/audit/hash.js';
import { InMemoryContentVault, PgInboxStore, registerInboxRoutes } from '../../src/inbox/index.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let store: PgInboxStore;
let app: ReturnType<typeof Fastify>;
let approverId: string;
let intentId: string;
const clock = { now: () => new Date(), nowMs: () => Date.now() };

beforeAll(async () => {
  db = await createTestDb('t16-inbox', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  const secrets = new InMemorySecretStore();
  await secrets.set(AUDIT_KEY_NAME, randomBytes(32));
  const audit = new PgAuditSink({ pool, secrets, clock });
  store = new PgInboxStore(pool);
  const person = await pool.query(`INSERT INTO people (kind) VALUES ('human') RETURNING id`);
  const u = await pool.query(
    `INSERT INTO user_accounts (person_id, person_kind, login, role) VALUES ($1, 'human', 'approver-t16', 'approver') RETURNING id`,
    [person.rows[0].id],
  );
  approverId = u.rows[0].id as string;
  intentId = randomUUID();
  await pool.query(
    `INSERT INTO intents (id, type, envelope, status, decided_by, decided_at)
     VALUES ($1, 'intent.crm.send_email', $2::jsonb, 'drafted', 'policy-engine', now())`,
    [intentId, JSON.stringify({ actor: { kind: 'agent', id: randomUUID() } })],
  );
  app = Fastify({ logger: false });
  registerInboxRoutes(app, {
    store, audit, vault: new InMemoryContentVault(), clock, instanceId: 'int-test',
    authenticate: async () => ({ id: approverId, role: 'approver' }),
  });
});
afterAll(async () => {
  await app.close();
  await pool.end();
  await db.drop();
});

describe('Inbox w Postgresie', () => {
  it('enqueue, odczyt z widoku, decyzja z outboxem i audytem w jednym przebiegu, idempotencja', async () => {
    await store.enqueue({ intentId, agentId: randomUUID(), type: 'intent.crm.send_email', requiresContentPreview: true });
    const list = await app.inject({ method: 'GET', url: '/api/v1/inbox?status=pending' });
    expect(list.json().items).toHaveLength(1);
    const id = list.json().items[0].id as string;
    expect(list.json().items[0].zone).toBe('attention');

    const key = randomUUID();
    const first = await app.inject({
      method: 'POST', url: `/api/v1/approvals/${id}/decision`,
      headers: { 'idempotency-key': key }, payload: { decision: 'approve' },
    });
    expect(first.statusCode).toBe(200);
    const again = await app.inject({
      method: 'POST', url: `/api/v1/approvals/${id}/decision`,
      headers: { 'idempotency-key': key }, payload: { decision: 'approve' },
    });
    expect(again.json().replayed).toBe(true);

    const ob = await pool.query(`SELECT subject FROM outbox WHERE subject = 'evt.approval.decided'`);
    expect(ob.rows).toHaveLength(1);
    const au = await pool.query(`SELECT action FROM audit_log WHERE action = 'inbox.approval.decided'`);
    expect(au.rows).toHaveLength(1);
    const row = await pool.query(`SELECT status, approver_id FROM approvals WHERE id = $1`, [id]);
    expect(row.rows[0]).toMatchObject({ status: 'approved_draft', approver_id: approverId });
  });
});
