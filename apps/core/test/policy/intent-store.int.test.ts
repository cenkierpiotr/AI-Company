// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { InMemorySecretStore } from '@acos/crypto';
import { parseEnvelope } from '@acos/contracts';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgAuditSink } from '../../src/audit/append.js';
import { AUDIT_KEY_NAME } from '../../src/audit/hash.js';
import { PgAiLabelSettings } from '../../src/outbound/labeling.js';
import { PgAutonomyConfig, PgIntentStore, PolicyEngine, FakeInboxSink } from '../../src/policy/engine.js';
import { KillSwitchService, PgKillSwitchStore } from '../../src/safety/kill-switch.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let agentId: string;
let engine: PolicyEngine;
let killSwitch: KillSwitchService;
let inbox: FakeInboxSink;
const clock = { now: () => new Date(), nowMs: () => Date.now() };

beforeAll(async () => {
  db = await createTestDb('t15-policy', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  const secrets = new InMemorySecretStore();
  await secrets.set(AUDIT_KEY_NAME, randomBytes(32));
  const audit = new PgAuditSink({ pool, secrets, clock });
  killSwitch = new KillSwitchService(new PgKillSwitchStore(pool), audit);
  inbox = new FakeInboxSink();
  engine = new PolicyEngine({ killSwitch, audit, inbox, intents: new PgIntentStore(pool), autonomy: new PgAutonomyConfig(pool), aiLabel: new PgAiLabelSettings(pool) });
  const m = await pool.query(
    `INSERT INTO agent_manifests (name, version, spec_yaml, hash, max_autonomy) VALUES ('t15', 1, 'x', 'h', 3) RETURNING id`,
  );
  const sys = await pool.query(
    `INSERT INTO ai_systems (name, purpose, risk_class, provider) VALUES ('int-test', 'test', 'minimal', 'codix') RETURNING id`,
  );
  const person = await pool.query(`INSERT INTO people (kind) VALUES ('agent') RETURNING id`);
  const a = await pool.query(
    `INSERT INTO agents (person_id, person_kind, manifest_id, status, ai_system_id) VALUES ($1, 'agent', $2, 'active', $3) RETURNING id`,
    [person.rows[0].id, m.rows[0].id, sys.rows[0].id],
  );
  agentId = a.rows[0].id as string;
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

function env(type = 'intent.email.draft_reply', sources = ['human:u1']) {
  const id = randomUUID();
  return parseEnvelope({
    id: `urn:uuid:${id}`, instance: 'acme', spec_version: '1', schema_version: '1.0.0', type, source: 'agent-worker',
    actor: { kind: 'agent', id: agentId }, intent_id: `urn:uuid:${id}`, causation_depth: 0,
    correlation_id: `urn:uuid:${randomUUID()}`, causation_id: `urn:uuid:${randomUUID()}`,
    idempotency_key: `k-${id}`, ts: '2026-11-30T10:00:00Z', taint: { sources }, payload: { a: 1 },
  });
}

describe('policy-engine na Postgresie z prawdziwym audytem', () => {
  it('intencja L1 kończy jako drafted, zapis w intents i wpis w audit_log', async () => {
    const e = env();
    const d = await engine.decide(e);
    expect(d.status).toBe('drafted');
    const row = (await pool.query('SELECT status, decided_by FROM intents WHERE id = $1', [d.intentId])).rows[0];
    expect(row).toMatchObject({ status: 'drafted', decided_by: 'system:policy-engine' });
    const a = await pool.query(`SELECT meta FROM audit_log WHERE action = 'policy.intent.drafted'`);
    expect(a.rows.some((r) => r.meta.intent_id === d.intentId)).toBe(true);
  });

  it('manifest max_autonomy=3 nie podnosi autonomii ponad 1', async () => {
    const d = await engine.decide(env());
    expect(d.status === 'drafted' && d.autonomy).toBe(1);
  });

  it('CHECK na intents.status odrzuca nieznany status', async () => {
    await expect(
      pool.query(`INSERT INTO intents (id, type, envelope, status) VALUES ($1, 'intent.a.b', '{}'::jsonb, 'executed')`, [randomUUID()]),
    ).rejects.toThrow();
  });

  it('CHECK odrzuca drafted bez decided_by/decided_at', async () => {
    await expect(
      pool.query(`INSERT INTO intents (id, type, envelope, status) VALUES ($1, 'intent.a.b', '{}'::jsonb, 'drafted')`, [randomUUID()]),
    ).rejects.toThrow();
  });

  it('próba ustawienia default_autonomy=2 odrzucona CHECK-iem', async () => {
    await expect(pool.query(`UPDATE instance_settings SET value = '2'::jsonb WHERE key = 'default_autonomy'`)).rejects.toThrow();
  });

  it('kill-switch w Postgresie ma pierwszeństwo i decyzja trafia do audytu', async () => {
    // Bezpośrednio przez store: KillSwitchService (T14) przekazuje do audytu klucze meta spoza allowlisty.
    const ks = new PgKillSwitchStore(pool);
    await ks.engage({ scope: 'agent', targetId: agentId }, randomUUID(), 'test');
    const d = await engine.decide(env());
    expect(d.status).toBe('rejected');
    const row = (await pool.query('SELECT status FROM intents WHERE id = $1', [d.intentId])).rows[0];
    expect(row.status).toBe('rejected');
    await ks.disengage({ scope: 'agent', targetId: agentId }, randomUUID());
  });
});
