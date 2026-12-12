// Wymaga Postgresa (ACOS_TEST_DATABASE_URL). Pokrywa kryteria T22: idempotencja, brak PESEL jawnie, jedna transakcja.
import { InMemorySecretStore, SubjectKeys, type Logger } from '@acos/crypto';
import { PgShredLogSink, PgSubjectKeyRepo, PiiVaultRepo, createClient } from '@acos/db';
import { RegexPiiDetector } from '@acos/guardrails';
import { FakeClock } from '@acos/testing';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgEventStore, registerEventsRoute } from '../src/api/events.js';
import { PgAuditSink } from '../src/audit/append.js';
import { AUDIT_KEY_NAME } from '../src/audit/hash.js';
import { buildApp } from '../src/app.js';
import { API_TOKEN_KEY_NAME, TokenService, bearerAuthenticator } from '../src/auth/tokens.js';
import { FakeInboxSink } from '../src/policy/engine.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../src/safety/kill-switch.js';
import { createTestDb, type TestDb } from './safety/pg-helper.js';

const silent: Logger = { debug() {}, info() {}, warn() {}, error() {} };
const PESEL = '44051401359';
let db: TestDb;
let pool: pg.Pool;
let sql: ReturnType<typeof createClient>;
let app: ReturnType<typeof buildApp>;
let token: string;

beforeAll(async () => {
  db = await createTestDb('t22-events', true);
  pool = new pg.Pool({ connectionString: db.url, max: 5 });
  sql = createClient(db.url);
  const secrets = new InMemorySecretStore();
  await secrets.set(AUDIT_KEY_NAME, randomBytes(32));
  await secrets.set(API_TOKEN_KEY_NAME, randomBytes(32));
  await secrets.set('kek-1', randomBytes(32));
  const clock = new FakeClock(new Date());
  const audit = new PgAuditSink({ pool, secrets, clock });
  const keys = new SubjectKeys({ secrets, repo: new PgSubjectKeyRepo(sql), shredLog: new PgShredLogSink(sql), logger: silent, now: () => new Date() });
  const tokens = new TokenService({ secrets, clock });
  token = await tokens.sign({ person_id: randomUUID(), role: 'admin' }, 600);
  app = buildApp({
    checks: { postgres: async () => {}, nats: async () => {} },
    register: (a) =>
      registerEventsRoute(a, {
        authenticate: bearerAuthenticator(tokens),
        killSwitch: new KillSwitchService(new InMemoryKillSwitchStore(), audit),
        store: new PgEventStore(pool),
        pii: new PiiVaultRepo(sql, keys),
        detector: new RegexPiiDetector(),
        secrets,
        clock,
        audit,
        inbox: new FakeInboxSink(),
      }),
  });
});
afterAll(async () => {
  await app.close();
  await sql.end();
  await pool.end();
  await db.drop();
});

const env = (key: string, payload: Record<string, unknown>) => ({
  id: `urn:uuid:${randomUUID()}`, instance: 'acme', spec_version: '1.0', schema_version: '1.0.0',
  type: 'crm.lead.created', source: 'webhook:stripe', actor: { kind: 'system', id: 'ingest' },
  intent_id: `urn:uuid:${randomUUID()}`, causation_depth: 0, correlation_id: `urn:uuid:${randomUUID()}`,
  causation_id: `urn:uuid:${randomUUID()}`, idempotency_key: key, ts: new Date().toISOString(),
  taint: { level: 'trusted', sources: [] }, payload,
});
const send = (body: ReturnType<typeof env>) =>
  app.inject({ method: 'POST', url: '/api/v1/events', headers: { authorization: `Bearer ${token}`, 'idempotency-key': body.idempotency_key }, payload: body });

describe('POST /api/v1/events (Postgres)', () => {
  it('zapisuje events_received i outbox, a PESEL nie występuje jawnie w żadnej tabeli', async () => {
    const r = await send(env('int-1', { note: `klient ${PESEL}` }));
    expect(r.statusCode).toBe(202);
    for (const t of ['events_received', 'outbox', 'audit_log']) {
      const { rows } = await pool.query(`SELECT count(*)::int c FROM ${t} WHERE ${t}::text LIKE $1`, [`%${PESEL}%`]);
      expect(rows[0].c).toBe(0);
    }
    const { rows } = await pool.query('SELECT count(*)::int c FROM pii_vault');
    expect(rows[0].c).toBe(1);
  });

  it('ten sam Idempotency-Key nie tworzy duplikatu w events_received ani outbox', async () => {
    const body = env('int-2', { n: 1 });
    const a = await send(body);
    const b = await send(body);
    expect(b.json().event_id).toBe(a.json().event_id);
    const ev = await pool.query(`SELECT count(*)::int c FROM events_received WHERE idempotency_key LIKE '%:' || $1`, ['int-2']);
    const ob = await pool.query(`SELECT count(*)::int c FROM outbox WHERE envelope->>'idempotency_key' = $1`, ['int-2']);
    expect(ev.rows[0].c).toBe(1);
    expect(ob.rows[0].c).toBe(1);
  });

  it('równoległe żądania z tym samym kluczem dają jeden wiersz', async () => {
    const body = env('int-3', { n: 2 });
    const rs = await Promise.all(Array.from({ length: 8 }, () => send(body)));
    expect(rs.every((r) => r.statusCode === 202)).toBe(true);
    const ev = await pool.query(`SELECT count(*)::int c FROM events_received WHERE idempotency_key LIKE '%:' || $1`, ['int-3']);
    expect(ev.rows[0].c).toBe(1);
  });
});
