import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './helpers/pg.js';

describe('schemat rdzenia (Postgres)', () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb('core-schema.int', true);
  });
  afterAll(async () => {
    await t.drop();
  });

  it('instance_settings ma wartości domyślne po migracji', async () => {
    const rows = await t.sql<{ key: string; value: unknown }[]>`SELECT key, value FROM instance_settings`;
    const m = new Map(rows.map((r) => [r.key, r.value]));
    expect(m.get('default_autonomy')).toBe(1);
    expect(m.get('ai_sender_label')).toBe(true);
    expect(m.get('night_mode')).toMatchObject({ enabled: false });
    expect(m.get('night_mode')).toHaveProperty('start');
    expect(m.get('night_mode')).toHaveProperty('end');
    expect(m.get('night_mode')).toHaveProperty('tz');
    expect(typeof m.get('embedding_dim')).toBe('number');
  });

  it('default_autonomy ma CHECK = 1 (L2-L4 zakazane w M0)', async () => {
    await expect(
      t.sql`UPDATE instance_settings SET value = '2'::jsonb WHERE key = 'default_autonomy'`,
    ).rejects.toThrow();
    await expect(
      t.sql`UPDATE instance_settings SET value = '"1"'::jsonb WHERE key = 'default_autonomy'`,
    ).rejects.toThrow();
  });

  it('ten sam (scope,key) drugi raz zwraca istniejący wynik', async () => {
    const first = await t.sql<{ result_ref: string; created: boolean }[]>`
      SELECT * FROM acos_idempotency_claim('consumer:billing', 'evt-1', 'res-A')`;
    const second = await t.sql<{ result_ref: string; created: boolean }[]>`
      SELECT * FROM acos_idempotency_claim('consumer:billing', 'evt-1', 'res-B')`;
    expect(first[0]).toMatchObject({ result_ref: 'res-A', created: true });
    expect(second[0]).toMatchObject({ result_ref: 'res-A', created: false });
    await expect(
      t.sql`INSERT INTO idempotency_keys (scope, key) VALUES ('consumer:billing', 'evt-1')`,
    ).rejects.toThrow(/unique|duplicate/i);
    // ten sam klucz w innym scope to osobny wpis
    const other = await t.sql<{ created: boolean }[]>`
      SELECT * FROM acos_idempotency_claim('consumer:crm', 'evt-1', 'res-C')`;
    expect(other[0]?.created).toBe(true);
  });

  it('wymiar wektora pochodzi z ustawienia embedding_dim', async () => {
    const [d] = await t.sql<{ dim: number }[]>`SELECT acos_embedding_dim() AS dim`;
    const dim = d?.dim as number;
    expect(dim).toBeGreaterThan(0);
    await t.sql.unsafe(`CREATE TEMP TABLE vec_probe (e vector(${dim}))`);
    const [tm] = await t.sql<{ typmod: number }[]>`
      SELECT atttypmod AS typmod FROM pg_attribute
      WHERE attrelid = 'vec_probe'::regclass AND attname = 'e'`;
    expect(tm?.typmod).toBe(dim);
    const [kd] = await t.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pg_tables WHERE tablename = 'knowledge_docs'`;
    expect(kd?.n).toBe(0);
  });

  it('outbox ma indeks częściowy WHERE published_at IS NULL', async () => {
    const rows = await t.sql<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes WHERE tablename = 'outbox'`;
    expect(rows.some((r) => /published_at IS NULL/.test(r.indexdef))).toBe(true);
  });

  it('process_definitions: UNIQUE(name,version)', async () => {
    await t.sql`INSERT INTO process_definitions (name, version, dsl) VALUES ('p', 1, '{}'::jsonb)`;
    await expect(
      t.sql`INSERT INTO process_definitions (name, version, dsl) VALUES ('p', 1, '{}'::jsonb)`,
    ).rejects.toThrow();
  });

  it('process_instances i tasks: statusy i klucze obce', async () => {
    const [def] = await t.sql<{ id: string }[]>`
      INSERT INTO process_definitions (name, version, dsl) VALUES ('q', 1, '{}'::jsonb) RETURNING id`;
    const [inst] = await t.sql<{ id: string; status: string }[]>`
      INSERT INTO process_instances (definition_id, correlation_id) VALUES (${def!.id}, 'corr-1')
      RETURNING id, status`;
    expect(inst?.status).toBe('pending');
    await expect(
      t.sql`INSERT INTO process_instances (definition_id, correlation_id, status)
            VALUES (${def!.id}, 'c2', 'bogus')`,
    ).rejects.toThrow();
    const [task] = await t.sql<{ state: string; attempts: number; taint: string }[]>`
      INSERT INTO tasks (instance_id, type, payload) VALUES (${inst!.id}, 'x', '{}'::jsonb)
      RETURNING state, attempts, taint`;
    expect(task).toMatchObject({ state: 'queued', attempts: 0 });
    await expect(
      t.sql`INSERT INTO tasks (instance_id, type, state) VALUES (${inst!.id}, 'x', 'bogus')`,
    ).rejects.toThrow();
    await expect(
      t.sql`INSERT INTO tasks (instance_id, type) VALUES (gen_random_uuid(), 'x')`,
    ).rejects.toThrow();
  });

  it('timers: kind active|statutory, paused_at i tz', async () => {
    await t.sql`INSERT INTO timers (kind, due_at, tz) VALUES ('statutory', now(), 'Europe/Warsaw')`;
    await t.sql`INSERT INTO timers (kind, due_at, paused_at, tz) VALUES ('active', now(), now(), 'UTC')`;
    await expect(t.sql`INSERT INTO timers (kind, due_at, tz) VALUES ('other', now(), 'UTC')`).rejects.toThrow();
  });

  it('outbox: wstawienie domyślnie niepublikowane, attempts=0', async () => {
    const [o] = await t.sql<{ published_at: Date | null; attempts: number }[]>`
      INSERT INTO outbox (subject, envelope) VALUES ('evt.test', '{"a":1}'::jsonb)
      RETURNING published_at, attempts`;
    expect(o).toMatchObject({ published_at: null, attempts: 0 });
  });

  it('app_rw ma CRUD na tabelach rdzenia', async () => {
    const rows = await t.sql<{ t: string }[]>`
      SELECT table_name AS t FROM information_schema.role_table_grants
      WHERE grantee = 'app_rw' AND privilege_type = 'INSERT' AND table_name = 'outbox'`;
    expect(rows).toHaveLength(1);
  });
});
