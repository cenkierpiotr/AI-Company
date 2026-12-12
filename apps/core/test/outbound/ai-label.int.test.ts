// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { parseEnvelope } from '@acos/contracts';
import { InMemorySecretStore } from '@acos/crypto';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgAuditSink } from '../../src/audit/append.js';
import { AUDIT_KEY_NAME } from '../../src/audit/hash.js';
import { PgAiLabelSettings, InMemoryAiLabelSettings } from '../../src/outbound/labeling.js';
import { registerAiLabelRoute } from '../../src/outbound/routes.js';
import { AI_FOOTER_TEXT, AI_GENERATED_HEADER, AI_SENDER_SUFFIX } from '../../src/templates/ai-label.js';
import {
  FakeInboxSink,
  PgAutonomyConfig,
  PgIntentStore,
  PolicyEngine,
} from '../../src/policy/engine.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';
import Fastify from 'fastify';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let agentId: string;
let engine: PolicyEngine;
let aiLabel: PgAiLabelSettings;
const clock = { now: () => new Date(), nowMs: () => Date.now() };

let pgAudit: PgAuditSink;
beforeAll(async () => {
  db = await createTestDb('t11-ai-label', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  const secrets = new InMemorySecretStore();
  await secrets.set(AUDIT_KEY_NAME, randomBytes(32));
  const audit = new PgAuditSink({ pool, secrets, clock });
  pgAudit = audit;
  const killSwitch = new KillSwitchService(new InMemoryKillSwitchStore(), audit);
  const inbox = new FakeInboxSink();
  aiLabel = new PgAiLabelSettings(pool);
  engine = new PolicyEngine({
    killSwitch,
    audit,
    inbox,
    intents: new PgIntentStore(pool),
    autonomy: new PgAutonomyConfig(pool),
    aiLabel,
  });
  const m = await pool.query(
    `INSERT INTO agent_manifests (name, version, spec_yaml, hash, max_autonomy) VALUES ('t11', 1, 'x', 'h', 3) RETURNING id`,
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

function env() {
  const id = randomUUID();
  return parseEnvelope({
    id: `urn:uuid:${id}`, instance: 'acme', spec_version: '1', schema_version: '1.0.0',
    type: 'intent.email.draft_reply', source: 'agent-worker',
    actor: { kind: 'agent', id: agentId }, intent_id: `urn:uuid:${id}`, causation_depth: 0,
    correlation_id: `urn:uuid:${randomUUID()}`, causation_id: `urn:uuid:${randomUUID()}`,
    idempotency_key: `k-${id}`, ts: '2026-11-30T10:00:00Z', taint: { sources: ['human:u1'] },
    payload: { sender_name: 'Asystent', body: 'Treść' },
  });
}

const admin = { id: '11111111-1111-4111-8111-111111111111', role: 'admin' as const };

describe('etykieta AI na Postgresie (instance_settings + audyt)', () => {
  it('domyślnie ai_sender_label=true: szkic z "(AI)", stopką i metadanymi', async () => {
    const d = await engine.decide(env());
    expect(d.status).toBe('drafted');
    if (d.status !== 'drafted') return;
    const p = d.draft.payload as Record<string, unknown>;
    expect(String(p['sender_name'])).toBe(`Asystent${AI_SENDER_SUFFIX}`);
    expect(String(p['body'])).toContain(AI_FOOTER_TEXT);
    expect(String(p[AI_GENERATED_HEADER])).toBe('true');
  });

  it('wyłączenie przez trasę admina (z potwierdzeniem) zdejmuje tylko etykietę nadawcy', async () => {
    const app = Fastify();
    registerAiLabelRoute(app, { reader: aiLabel, writer: aiLabel, audit: pgAudit, authenticate: async () => admin });
    const res = await app.inject({
      method: 'POST', url: '/admin/ai-label',
      payload: { enabled: false, confirm_acknowledged: true, reason: 'test integracyjny' },
    });
    expect(res.statusCode).toBe(200);
    const row = (await pool.query(`SELECT value FROM instance_settings WHERE key = 'ai_sender_label'`)).rows[0];
    expect(row.value).toBe(false);
    const d = await engine.decide(env());
    expect(d.status).toBe('drafted');
    if (d.status !== 'drafted') return;
    const p = d.draft.payload as Record<string, unknown>;
    expect(String(p['sender_name'])).toBe('Asystent');
    expect(String(p['body'])).toContain(AI_FOOTER_TEXT);
    expect(String(p[AI_GENERATED_HEADER])).toBe('true');
  });

  it('włączenie z powrotem działa i wpis audytu zapisany w audit_log', async () => {
    const app = Fastify();
    registerAiLabelRoute(app, { reader: aiLabel, writer: aiLabel, audit: pgAudit, authenticate: async () => admin });
    const res = await app.inject({
      method: 'POST', url: '/admin/ai-label',
      payload: { enabled: true, confirm_acknowledged: false, reason: 'przywrócenie domyślnego stanu' },
    });
    expect(res.statusCode).toBe(200);
    const rows = await pool.query(`SELECT meta FROM audit_log WHERE action = 'settings.ai_sender_label.set'`);
    expect(rows.rows.length).toBeGreaterThan(0);
  });

  it('InMemoryAiLabelSettings domyślnie true (spójność z migracją 0001)', async () => {
    expect(await new InMemoryAiLabelSettings().senderLabelEnabled()).toBe(true);
    expect(await new InMemoryAiLabelSettings(false).senderLabelEnabled()).toBe(false);
  });
});
