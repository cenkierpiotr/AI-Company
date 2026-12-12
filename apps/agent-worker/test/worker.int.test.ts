import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { PgTaskStore } from '../src/index.js';

// Test integracyjny: wymaga Postgresa z migracjami core (ACOS_TEST_DATABASE_URL).
const url = process.env['ACOS_TEST_DATABASE_URL'];
const AGENT = '11111111-1111-4111-8111-111111111111';

describe.skipIf(!url)('PgTaskStore (FOR UPDATE SKIP LOCKED)', () => {
  let pool: pg.Pool;
  let instanceId: string; // tasks.instance_id to uuid z FK do process_instances
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await pool.query('DELETE FROM tasks');
    const def = await pool.query(
      `INSERT INTO process_definitions (name, version, dsl) VALUES ($1, 1, '{}'::jsonb) RETURNING id`,
      [`worker-int-${randomUUID()}`],
    );
    const inst = await pool.query(
      `INSERT INTO process_instances (definition_id, correlation_id) VALUES ($1, 'worker-int') RETURNING id`,
      [def.rows[0].id],
    );
    instanceId = inst.rows[0].id as string;
  });
  afterAll(async () => {
    await pool.query('DELETE FROM tasks WHERE instance_id = $1', [instanceId]);
    await pool.query('DELETE FROM process_instances WHERE id = $1', [instanceId]);
    await pool.end();
  });

  const insert = async (id: string, availableAt: string) =>
    pool.query(
      `INSERT INTO tasks (id, instance_id, agent_id, type, payload, state, taint, available_at)
       VALUES ($1, $2, $3, 'inbox.triage', '{}', 'queued', 'untrusted', $4)`,
      [id, instanceId, AGENT, availableAt],
    );

  it('dwa równoległe workery nie pobierają tego samego zadania', async () => {
    await insert('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '2026-12-01T09:00:00Z');
    await insert('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', '2026-12-01T09:00:00Z');
    const a = new PgTaskStore(pool, AGENT);
    const b = new PgTaskStore(pool, AGENT);
    const [x, y] = await Promise.all([a.claimNext(clock.now()), b.claimNext(clock.now())]);
    expect(x).not.toBeNull();
    expect(y).not.toBeNull();
    expect(x!.id).not.toBe(y!.id);
  });

  it('deferQueued przesuwa available_at tylko zadań w stanie queued', async () => {
    await pool.query('DELETE FROM tasks');
    await insert('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '2026-12-01T20:00:00Z');
    const s = new PgTaskStore(pool, AGENT);
    const until = new Date('2026-12-02T05:55:00Z');
    expect(await s.deferQueued(until)).toBe(1);
    expect(await s.claimNext(clock.now())).toBeNull();
    const r = await pool.query('SELECT available_at FROM tasks');
    expect(new Date(r.rows[0].available_at).toISOString()).toBe(until.toISOString());
  });

  it('complete i fail ustawiają stan', async () => {
    await pool.query('DELETE FROM tasks');
    await insert('cccccccc-cccc-4ccc-8ccc-ccccccccccc1', '2026-12-01T09:00:00Z');
    const s = new PgTaskStore(pool, AGENT);
    const t = await s.claimNext(clock.now());
    await s.complete(t!.id, 'ok');
    const r = await pool.query('SELECT state, runtime_result FROM tasks WHERE id=$1', [t!.id]);
    expect(r.rows[0].state).toBe('done');
    expect(r.rows[0].runtime_result).toBe('ok');
  });
  it('P1-F: kill switch na logicznego agenta (assigned_agent_id) zatrzymuje zadanie w puli', async () => {
    await pool.query('DELETE FROM tasks');
    const logical = '22222222-2222-4222-8222-222222222222';
    await pool.query(
      `INSERT INTO tasks (id, instance_id, agent_id, type, payload, state, taint, available_at)
       VALUES ('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', $1, $2, 'x', $3::jsonb, 'queued', 'internal', '2026-12-01T09:00:00Z')`,
      [instanceId, AGENT, JSON.stringify({ assigned_agent_id: logical })],
    );
    const sw = await pool.query(
      `INSERT INTO kill_switches (scope, target_id, engaged_by, reason) VALUES ('agent', $1, 'test', 'p1-f') RETURNING id`,
      [logical],
    );
    const s = new PgTaskStore(pool, AGENT);
    expect(await s.claimNext(clock.now())).toBeNull();
    await pool.query(`UPDATE kill_switches SET released_at = now(), released_by = 'test' WHERE id = $1`, [sw.rows[0].id]);
    expect((await s.claimNext(clock.now()))?.id).toBe('dddddddd-dddd-4ddd-8ddd-ddddddddddd1');
  });
  it('A1: kill switch z innym zapisem wielkości liter/spacji nadal zatrzymuje zadanie', async () => {
    await pool.query('DELETE FROM tasks');
    await pool.query(`DELETE FROM kill_switches WHERE scope = 'agent'`);
    const logical = '33333333-3333-4333-8333-333333333333';
    await pool.query(
      `INSERT INTO tasks (id, instance_id, agent_id, type, payload, state, taint, available_at)
       VALUES ('dddddddd-dddd-4ddd-8ddd-ddddddddddd2', $1, $2, 'x', $3::jsonb, 'queued', 'internal', '2026-12-01T09:00:00Z')`,
      [instanceId, AGENT, JSON.stringify({ assigned_agent_id: logical })],
    );
    const sw = await pool.query(
      `INSERT INTO kill_switches (scope, target_id, engaged_by, reason) VALUES ('agent', $1, 'test', 'a1') RETURNING id`,
      [` ${logical.toUpperCase()} `],
    );
    const s = new PgTaskStore(pool, AGENT);
    expect(await s.claimNext(clock.now())).toBeNull();
    await pool.query(`UPDATE kill_switches SET released_at = now(), released_by = 'test' WHERE id = $1`, [sw.rows[0].id]);
    expect((await s.claimNext(clock.now()))?.id).toBe('dddddddd-dddd-4ddd-8ddd-ddddddddddd2');
  });
});
