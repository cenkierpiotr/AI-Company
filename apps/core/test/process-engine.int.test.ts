// Wymaga Postgresa (ACOS_TEST_DATABASE_URL).
import { parseEnvelope } from '@acos/contracts';
import { FakeClock } from '@acos/testing';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeInboxSink } from '../src/policy/engine.js';
import { PgProcessStore, ProcessEngine } from '../src/process/engine.js';
import { InMemorySecretStore } from '@acos/crypto';
import { randomBytes } from 'node:crypto';
import { PgAuditSink } from '../src/audit/append.js';
import { AUDIT_KEY_NAME } from '../src/audit/hash.js';
import { createTestDb, type TestDb } from './safety/pg-helper.js';

const AGENT = randomUUID();
let db: TestDb;
let pool: pg.Pool;
let engine: ProcessEngine;
const inbox = new FakeInboxSink();

beforeAll(async () => {
  db = await createTestDb('t22-process', true);
  pool = new pg.Pool({ connectionString: db.url, max: 5 });
  await pool.query(
    `INSERT INTO process_definitions (name, version, dsl, is_active) VALUES ('nowy-lead', 1, $1::jsonb, true)`,
    [JSON.stringify({ trigger: { event_type: 'crm.lead.*' }, steps: [{ kind: 'assign_task', agent_id: AGENT, task_type: 'qualify_lead' }] })],
  );
  engine = new ProcessEngine({ store: new PgProcessStore(pool), inbox, clock: new FakeClock(new Date()) });
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

const env = (depth = 0) =>
  ({
    ...parseEnvelope({
      id: `urn:uuid:${randomUUID()}`, instance: 'acme', spec_version: '1.0', schema_version: '1.0.0',
      type: 'crm.lead.created', source: 'webhook:x', actor: { kind: 'system', id: 'ingest' },
      intent_id: `urn:uuid:${randomUUID()}`, causation_depth: 0, correlation_id: `urn:uuid:${randomUUID()}`,
      causation_id: `urn:uuid:${randomUUID()}`, idempotency_key: `k-${randomUUID()}`, ts: new Date().toISOString(),
      taint: { level: 'untrusted', sources: ['webhook:x'] }, payload: {},
    }),
    causation_depth: depth,
  });

describe('ProcessEngine (Postgres)', () => {
  it('tworzy instancję i zadanie, a ponowne dostarczenie jest idempotentne', async () => {
    const e = env();
    expect((await engine.handle(e)).status).toBe('created');
    expect((await engine.handle(e)).status).toBe('duplicate');
    const i = await pool.query('SELECT count(*)::int c FROM process_instances');
    const t = await pool.query('SELECT count(*)::int c FROM tasks');
    expect(i.rows[0].c).toBe(1);
    expect(t.rows[0].c).toBe(1);
  });

  it('causation_depth 6 tworzy pozycję inboxu bez nowych instancji', async () => {
    const before = await pool.query('SELECT count(*)::int c FROM process_instances');
    expect((await engine.handle(env(6))).status).toBe('depth_exceeded');
    expect(inbox.items).toHaveLength(1);
    const after = await pool.query('SELECT count(*)::int c FROM process_instances');
    expect(after.rows[0].c).toBe(before.rows[0].c);
  });
});

// P1-F: pula agenta serwisowego tylko dla procesow z allowlisty; reszta zostaje queued na logicznym agencie z powodem.
describe('PgProcessStore: polityka puli (P1-F)', () => {
  it('proces z allowlisty trafia do agenta serwisowego, proces poza lista zostaje queued z powodem i callbackiem', async () => {
    const { buildServicePoolPolicy } = await import('../src/process/pool-policy.js');
    const svc = randomUUID();
    const person = (await pool.query(`INSERT INTO people (kind) VALUES ('agent') RETURNING id`)).rows[0].id as string;
    const man = (
      await pool.query(`INSERT INTO agent_manifests (name, version, spec_yaml, hash, max_autonomy) VALUES ('acos-agent-worker', 1, 'x', $1, 1) ON CONFLICT (name, version) DO UPDATE SET hash = EXCLUDED.hash RETURNING id`, [randomUUID()])
    ).rows[0].id as string;
    const sys = (
      await pool.query(`INSERT INTO ai_systems (name, version, purpose, risk_class, provider) VALUES ('pool-int', 1, 'x', 'limited', 'codix') ON CONFLICT (name, version) DO UPDATE SET updated_at = now() RETURNING id`)
    ).rows[0].id as string;
    await pool.query(`INSERT INTO agents (id, person_id, person_kind, manifest_id, status, ai_system_id) VALUES ($1, $2, 'agent', $3, 'active', $4)`, [svc, person, man, sys]);
    const held: string[] = [];
    const store = new PgProcessStore(pool, {
      policy: buildServicePoolPolicy({ ACOS_POOL_PROCESS_ALLOWLIST: 'pool-ok' }, []),
      onPoolDenied: (d) => void held.push(`${d.processName}:${d.reason}`),
    });
    const logical = randomUUID();
    const mk = (name: string) => ({ id: randomUUID(), name, dsl: { trigger: { event_type: 'x' }, steps: [] } });
    const task = { agentId: logical, type: 't', taint: 'internal' as const, availableAt: new Date(), payload: {} };
    const defs = [mk('pool-ok'), mk('pool-no')];
    for (const d of defs) {
      await pool.query(`INSERT INTO process_definitions (id, name, version, dsl, is_active) VALUES ($1, $2, 1, $3::jsonb, false)`, [d.id, d.name, JSON.stringify(d.dsl)]);
      await store.start({ eventId: randomUUID(), correlationId: 'c', definition: d, tasks: [task] });
    }
    const rows = (await pool.query(`SELECT d.name, t.agent_id, t.state, t.payload FROM tasks t JOIN process_instances i ON i.id = t.instance_id JOIN process_definitions d ON d.id = i.definition_id WHERE d.name IN ('pool-ok','pool-no')`)).rows;
    const ok = rows.find((r) => r.name === 'pool-ok');
    const no = rows.find((r) => r.name === 'pool-no');
    expect(ok.agent_id).toBe(svc);
    expect(no.agent_id).toBe(logical);
    expect(no.state).toBe('queued');
    expect(String(no.payload.pool_hold_reason)).toContain('allowlista');
    expect(held).toHaveLength(1);
  });
});

// P1-G: prawdziwy PgAuditSink (nie atrapa): wpis process.pool_task_held powstaje w tej samej transakcji co zadanie.
describe('PgProcessStore: audyt pool_task_held z prawdziwym PgAuditSink (P1-G)', () => {
  const setupAudit = async () => {
    const secrets = new InMemorySecretStore();
    await secrets.set(AUDIT_KEY_NAME, randomBytes(32));
    const audit = new PgAuditSink({ pool, secrets, clock: { now: () => new Date(), nowMs: () => Date.now() } });
    const { buildServicePoolPolicy } = await import('../src/process/pool-policy.js');
    const sys = randomUUID();
    const store = new PgProcessStore(pool, {
      policy: buildServicePoolPolicy({ ACOS_POOL_PROCESS_ALLOWLIST: '' }, []),
      onPoolDenied: async (d, tx) => {
        await audit.append(
          { actor: { kind: 'system', id: sys }, action: 'process.pool_task_held', meta: { process_name: d.processName, agent_id: d.logicalAgentId, kind: d.taskType, reason_code: d.reasonCode } },
          { tx },
        );
      },
    });
    return { store, audit };
  };
  const defOf = async (name: string) => {
    const id = randomUUID();
    await pool.query(`INSERT INTO process_definitions (id, name, version, dsl, is_active) VALUES ($1, $2, 1, $3::jsonb, false)`, [id, name, JSON.stringify({ trigger: { event_type: 'x' }, steps: [] })]);
    return { id, name, dsl: { trigger: { event_type: 'x' }, steps: [] } };
  };

  it('start poza allowlista zapisuje wpis audytu z kodem powodu i nie rzuca wyjatku', async () => {
    const { store } = await setupAudit();
    const logical = randomUUID();
    const r = await store.start({ eventId: randomUUID(), correlationId: 'c', definition: await defOf('audit-held'), tasks: [{ agentId: logical, type: 't', taint: 'internal', availableAt: new Date(), payload: {} }] });
    expect(r).toBe('created');
    const rows = (await pool.query(`SELECT meta FROM audit_log WHERE action = 'process.pool_task_held' AND meta->>'agent_id' = $1`, [logical])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].meta).toMatchObject({ process_name: 'audit-held', kind: 't', reason_code: 'pool_not_allowlisted' });
  });

  it('blad audytu wycofuje start (fail closed): brak instancji i zadania bez sladu', async () => {
    const { store } = await setupAudit();
    const failing = new PgProcessStore(pool, { policy: (store as unknown as { opts: { policy: never } }).opts.policy, onPoolDenied: async () => { throw new Error('audyt niedostepny'); } });
    const logical = randomUUID();
    const def = await defOf('audit-fail');
    const eventId = randomUUID();
    await expect(failing.start({ eventId, correlationId: 'c', definition: def, tasks: [{ agentId: logical, type: 't', taint: 'internal', availableAt: new Date(), payload: {} }] })).rejects.toThrow('audyt niedostepny');
    const n = (await pool.query(`SELECT count(*)::int c FROM tasks WHERE agent_id = $1`, [logical])).rows[0].c;
    expect(n).toBe(0);
  });
});
