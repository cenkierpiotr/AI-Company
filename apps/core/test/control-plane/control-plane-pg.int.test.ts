// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EnsureDefinitionProcessStore, PgManifestStore, PgTaskReader } from '../../src/control-plane/stores.js';
import type { AgentManifest } from '../../src/control-plane/types.js';
import { PgProcessStore, type ProcessDefinition } from '../../src/process/engine.js';
import { InMemorySecretStore } from '@acos/crypto';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PgAuditSink } from '../../src/audit/append.js';
import { AUDIT_KEY_NAME } from '../../src/audit/hash.js';
import { ControlPlaneService, PgControlPlaneState, ProcessCatalog } from '../../src/control-plane/index.js';
import { buildServicePoolPolicy } from '../../src/process/pool-policy.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;

const manifest = (over: Record<string, unknown> = {}): AgentManifest =>
  ({ api_version: 'v1alpha1', name: 'demo-agent', role: 'Demo', max_autonomy: 1, skill_version_ids: [randomUUID()], tools: ['query_domain'], ...over }) as AgentManifest;

beforeAll(async () => {
  db = await createTestDb('control-plane-pg', true);
  pool = new pg.Pool({ connectionString: db.url, max: 5 });
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('PgManifestStore', () => {
  it('rejestruje wersje: ten sam hash = ta sama wersja, nowy hash = version+1', async () => {
    const s = new PgManifestStore(pool);
    const spec = manifest();
    const v1 = await s.register(spec, 'hash-1');
    expect(v1).toMatchObject({ name: 'demo-agent', version: 1, hash: 'hash-1', created: true, maxAutonomy: 1 });
    const same = await s.register(spec, 'hash-1');
    expect(same).toMatchObject({ id: v1.id, version: 1, created: false });
    const v2 = await s.register(manifest({ max_autonomy: 2 }), 'hash-2');
    expect(v2).toMatchObject({ version: 2, created: true, maxAutonomy: 2 });
    expect(v2.id).not.toBe(v1.id);
    const n = await pool.query(`SELECT count(*)::int c FROM agent_manifests WHERE name = 'demo-agent'`);
    expect((n.rows[0] as { c: number }).c).toBe(2);
  });

  it('get zwraca najnowszą wersję albo wskazaną, spec przechodzi rundę YAML', async () => {
    const s = new PgManifestStore(pool);
    const latest = await s.get('demo-agent');
    expect(latest).toMatchObject({ version: 2, created: false, maxAutonomy: 2 });
    expect(latest?.spec).toMatchObject({ name: 'demo-agent', role: 'Demo', max_autonomy: 2, tools: ['query_domain'] });
    const first = await s.get('demo-agent', 1);
    expect(first).toMatchObject({ version: 1, hash: 'hash-1' });
    expect(await s.get('demo-agent', 99)).toBeUndefined();
    expect(await s.get('brak-takiego')).toBeUndefined();
  });

  it('nazwy są niezależne: każda zaczyna od wersji 1; autonomia spoza 1..4 odrzucona przez CHECK', async () => {
    const s = new PgManifestStore(pool);
    expect((await s.register(manifest({ name: 'inny-agent' }), 'h-x')).version).toBe(1);
    await expect(s.register(manifest({ name: 'zly-agent', max_autonomy: 9 }), 'h-y')).rejects.toThrow();
  });

  it('wyścig o tę samą wersję kończy się błędem UNIQUE dla jednego z rejestrujących', async () => {
    const s = new PgManifestStore(pool);
    const results = await Promise.allSettled([1, 2, 3, 4].map((i) => s.register(manifest({ name: 'wyscig-agent', role: `R${i}` }), `h-race-${i}`)));
    const ok = results.filter((r) => r.status === 'fulfilled');
    expect(ok.length).toBeGreaterThanOrEqual(1);
    const rows = await pool.query(`SELECT version FROM agent_manifests WHERE name = 'wyscig-agent' ORDER BY version`);
    const versions = (rows.rows as Array<{ version: number }>).map((r) => r.version);
    expect(new Set(versions).size).toBe(versions.length);
    expect(versions[0]).toBe(1);
  });
});

describe('PgTaskReader', () => {
  const INST = randomUUID();
  const A1 = randomUUID();
  const A2 = randomUUID();
  const DEF = randomUUID();
  const ids: string[] = [];

  beforeAll(async () => {
    await pool.query(`INSERT INTO process_definitions (id, name, version, dsl, is_active) VALUES ($1, 'tasks-def', 1, '{}'::jsonb, false)`, [DEF]);
    await pool.query(`INSERT INTO process_instances (id, definition_id, status, correlation_id) VALUES ($1, $2, 'running', 'corr-12345678')`, [INST, DEF]);
    // 5 zadań: dwa z tym samym available_at (porządek keyset po id), różne stany/agenci/typy.
    const rows: Array<[string | null, string, string, string, string]> = [
      [A1, 'qualify', 'queued', '2026-12-06T10:00:00Z', 'trusted'],
      [A1, 'qualify', 'queued', '2026-12-06T10:00:00Z', 'internal'],
      [A1, 'send', 'running', '2026-12-06T10:01:00Z', 'untrusted'],
      [A2, 'qualify', 'done', '2026-12-06T10:02:00Z', 'untrusted'],
      [null, 'review', 'failed', '2026-12-06T10:03:00Z', 'untrusted'],
    ];
    for (const [agent, type, state, at, taint] of rows) {
      const r = await pool.query(
        `INSERT INTO tasks (instance_id, agent_id, type, payload, state, taint, available_at, attempts) VALUES ($1, $2, $3, '{"email":"a@b.pl"}'::jsonb, $4, $5, $6::timestamptz, 2) RETURNING id`,
        [INST, agent, type, state, taint, at],
      );
      ids.push((r.rows[0] as { id: string }).id);
    }
  });

  it('lista z filtrami stanu, agenta, typu i instancji; payload nie jest zwracany', async () => {
    const r = new PgTaskReader(pool);
    expect((await r.list({ limit: 50 })).items).toHaveLength(5);
    expect((await r.list({ limit: 50, state: 'queued' })).items).toHaveLength(2);
    expect((await r.list({ limit: 50, agentId: A1 })).items).toHaveLength(3);
    expect((await r.list({ limit: 50, type: 'qualify' })).items).toHaveLength(3);
    expect((await r.list({ limit: 50, agentId: A1, type: 'qualify', state: 'queued' })).items).toHaveLength(2);
    expect((await r.list({ limit: 50, instanceId: INST })).items).toHaveLength(5);
    expect((await r.list({ limit: 50, instanceId: randomUUID() })).items).toHaveLength(0);
    const first = (await r.list({ limit: 1 })).items[0]!;
    expect(Object.keys(first).sort()).toEqual(['agent_id', 'attempts', 'available_at', 'id', 'instance_id', 'state', 'taint', 'type']);
    expect(first.attempts).toBe(2);
    expect(first.available_at).toBe('2026-12-06T10:00:00.000Z');
    expect((await r.list({ limit: 50 })).items.find((t) => t.agent_id === null)?.type).toBe('review');
  });

  it('paginacja keyset (available_at, id) przechodzi wszystkie zadania bez dubli i luk', async () => {
    const r = new PgTaskReader(pool);
    const seen: string[] = [];
    let cursor: { at: string; id: string } | undefined;
    for (let page = 0; page < 10; page++) {
      const res = await r.list({ limit: 2, ...(cursor ? { cursor } : {}) });
      seen.push(...res.items.map((t) => t.id));
      if (!res.next) break;
      cursor = res.next;
    }
    expect(seen).toHaveLength(5);
    expect(new Set(seen)).toEqual(new Set(ids));
    const all = (await r.list({ limit: 50 })).items;
    expect(seen).toEqual(all.map((t) => t.id));
  });
});

describe('EnsureDefinitionProcessStore', () => {
  const def = (): ProcessDefinition => ({ id: randomUUID(), name: `reczny-${randomUUID().slice(0, 8)}`, dsl: { trigger: { event_type: 'crm.lead.*' }, steps: [{ kind: 'assign_task', agent_id: randomUUID(), task_type: 'qualify_lead' }] } as ProcessDefinition['dsl'] });
  const start = (store: EnsureDefinitionProcessStore, d: ProcessDefinition, eventId: string, agentId = randomUUID()) =>
    store.start({ eventId, correlationId: 'corr-12345678', definition: d, tasks: [{ agentId, type: 'qualify_lead', taint: 'internal', availableAt: new Date('2026-12-06T10:00:00Z'), payload: {} }] });

  it('zakłada nieaktywną definicję (FK), startuje instancję i zadanie; ponowny start jest duplikatem', async () => {
    const store = new EnsureDefinitionProcessStore(pool, new PgProcessStore(pool));
    const d = def();
    expect(await start(store, d, 'evt-a')).toBe('created');
    const row = await pool.query('SELECT name, version, is_active FROM process_definitions WHERE id = $1', [d.id]);
    expect(row.rows[0]).toMatchObject({ name: d.name, version: 1, is_active: false });
    expect((await pool.query('SELECT count(*)::int c FROM process_instances WHERE definition_id = $1', [d.id])).rows[0]).toMatchObject({ c: 1 });
    expect((await pool.query('SELECT count(*)::int c FROM tasks t JOIN process_instances i ON i.id = t.instance_id WHERE i.definition_id = $1', [d.id])).rows[0]).toMatchObject({ c: 1 });
    expect(await start(store, d, 'evt-a')).toBe('duplicate');
    expect((await pool.query('SELECT count(*)::int c FROM process_definitions WHERE id = $1', [d.id])).rows[0]).toMatchObject({ c: 1 });
    expect(await start(store, d, 'evt-b')).toBe('created');
    expect((await pool.query('SELECT count(*)::int c FROM process_instances WHERE definition_id = $1', [d.id])).rows[0]).toMatchObject({ c: 2 });
  });

  it('nowa definicja nie trafia do definitions() silnika (is_active=false), aktywne zostają', async () => {
    const inner = new PgProcessStore(pool);
    const store = new EnsureDefinitionProcessStore(pool, inner);
    const d = def();
    await start(store, d, 'evt-c');
    const active = await store.definitions();
    expect(active.map((x) => x.id)).not.toContain(d.id);
    const activeId = randomUUID();
    await pool.query(`INSERT INTO process_definitions (id, name, version, dsl, is_active) VALUES ($1, 'aktywna-def', 1, $2::jsonb, true)`, [activeId, JSON.stringify(d.dsl)]);
    expect((await store.definitions()).map((x) => x.id)).toContain(activeId);
  });

  it('kolizja nazwy (name, version) z istniejącą definicją o innym id kończy się błędem FK instancji, nie cichym sukcesem', async () => {
    const store = new EnsureDefinitionProcessStore(pool, new PgProcessStore(pool));
    const d1 = def();
    await start(store, d1, 'evt-d');
    const d2 = { ...def(), name: d1.name };
    await expect(start(store, d2, 'evt-e')).rejects.toThrow();
  });
});

// P1-H: zapis plaszczyzny sterowania w trybie trwalym z PRAWDZIWYM PgAuditSink (nie atrapa): brak wyjatku, wpisy w audit_log.
describe('ControlPlaneService + PgAuditSink (P1-H)', () => {
  it('rejestracja manifestu, szkic agenta i start instancji zapisuja wpisy audytu bez bledu allowlisty', async () => {
    const secrets = new InMemorySecretStore();
    await secrets.set(AUDIT_KEY_NAME, randomBytes(32));
    const clock = { now: () => new Date(), nowMs: () => Date.now() };
    const audit = new PgAuditSink({ pool, secrets, clock });
    const sys = randomUUID();
    const processesDir = fileURLToPath(new URL('../../../../processes', import.meta.url));
    const catalog = ProcessCatalog.fromDir(processesDir);
    const poolStore = new PgProcessStore(pool, {
      policy: buildServicePoolPolicy({ ACOS_POOL_PROCESS_ALLOWLIST: '' }, []),
      onPoolDenied: async (d, tx) => {
        await audit.append({ actor: { kind: 'system', id: sys }, action: 'process.pool_task_held', meta: { process_name: d.processName, agent_id: d.logicalAgentId, kind: d.taskType, reason_code: d.reasonCode } }, { tx });
      },
    });
    const service = new ControlPlaneService({
      manifests: new PgManifestStore(pool),
      state: new PgControlPlaneState(pool),
      processes: new EnsureDefinitionProcessStore(pool, poolStore),
      catalog,
      tasks: new PgTaskReader(pool),
      audit,
      clock,
    });
    const actor = { kind: 'human' as const, id: randomUUID(), role: 'admin' as const };
    const cid = randomUUID();
    const rec = await service.registerManifest(actor, manifest({ name: 'cp-audit-agent' }), cid);
    await service.createAgent(actor, { manifest_name: rec.name, job_title: 'Tester' }, cid);
    const first = catalog.names().find((n) => (catalog.get(n)?.taskSteps.length ?? 0) > 0)!;
    const started = await service.startInstance(actor, { process: first }, randomUUID(), cid);
    expect(started.status).toBe('created');
    const actions = (await pool.query(`SELECT action, meta FROM audit_log WHERE meta->>'correlation_id' = $1 ORDER BY seq`, [cid])).rows;
    expect(actions.map((r) => r.action)).toEqual(expect.arrayContaining(['agent.manifest_registered', 'agent.created_draft', 'process.instance_started']));
    expect(actions.find((r) => r.action === 'process.instance_started').meta).toMatchObject({ process_name: first, status: 'created' });
    const held = (await pool.query(`SELECT 1 FROM audit_log WHERE action = 'process.pool_task_held' AND meta->>'process_name' = $1`, [first])).rows;
    expect(held.length).toBeGreaterThan(0);
  });
});
