// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { type ProcessStep, type StepCompensation } from '@acos/contracts';
import { FakeClock } from '@acos/testing';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgWorkflowStore, WorkflowRuntime, deterministicInstanceId, type StepCall, type StepExecutors } from '../../src/process/workflow.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
const DEF = randomUUID();
const task = (id: string, extra: Record<string, unknown> = {}): ProcessStep => ({ kind: 'assign_task', id, agent: 'ag', task_type: `t.${id}`, ...extra }) as ProcessStep;
const comp = (id: string) => ({ compensate: { kind: 'assign_task', agent: 'ag', task_type: `undo.${id}` } });

beforeAll(async () => {
  db = await createTestDb('process-runtime-pg', true);
  pool = new pg.Pool({ connectionString: db.url, max: 5 });
  await pool.query(`INSERT INTO process_definitions (id, name, version, dsl, is_active) VALUES ($1, 'saga', 1, '{}'::jsonb, false)`, [DEF]);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

function setup(steps: ProcessStep[], over: Partial<StepExecutors> = {}) {
  const store = new PgWorkflowStore(pool);
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const log: string[] = [];
  const executors: StepExecutors = {
    assignTask: async (c) => void log.push(`assign:${c.stepId}`),
    requestApproval: async (c) => void log.push(`approval:${c.stepId}`),
    callDomain: async () => ({ ok: true }),
    compensate: async (c: StepCall & { compensation: StepCompensation }) => void log.push(`comp:${c.stepId}`),
    ...over,
  };
  const rt = new WorkflowRuntime({ store, clock, executors, steps: async () => steps });
  const id = deterministicInstanceId(`evt-${randomUUID()}`, DEF);
  const start = () => rt.start({ instanceId: id, definitionId: DEF, correlationId: 'corr-12345678', context: { k: 1 } }, steps);
  const statuses = async () => Object.fromEntries((await store.loadRuns(id)).map((r) => [r.stepId, r.status]));
  const events = async () => (await pool.query('SELECT seq, step_id, event FROM process_step_events WHERE instance_id = $1 ORDER BY seq', [id])).rows as Array<{ seq: string; step_id: string | null; event: string }>;
  const init = (stepIds: string[]) => store.initInstance({ instanceId: id, definitionId: DEF, correlationId: 'corr-12345678', context: {}, stepIds, at: clock.now() });
  return { store, clock, log, rt, id, start, statuses, events, init };
}

describe('PgWorkflowStore (Postgres, migracja 0441)', () => {
  it('start jest atomowy i idempotentny, tworzy wiersze kroków', async () => {
    const t = setup([task('a'), task('b', { needs: ['a'] })]);
    expect(await t.start()).toBe('created');
    expect(await t.start()).toBe('duplicate');
    const inst = await t.store.loadInstance(t.id);
    expect(inst?.definitionId).toBe(DEF);
    expect(inst?.context).toEqual({ k: 1 });
    expect(await t.statuses()).toEqual({ a: 'waiting', b: 'pending' });
    const n = await pool.query('SELECT count(*)::int c FROM process_step_runs WHERE instance_id = $1', [t.id]);
    expect((n.rows[0] as { c: number }).c).toBe(2);
  });

  it('claim jest atomowy (wygrywa jeden), patch warunkowy nadaje done_seq rosnąco', async () => {
    const t = setup([task('a'), task('b'), task('c')]);
    await t.init(['a', 'b', 'c']);
    const wins = await Promise.all([1, 2, 3, 4].map(() => t.store.claim(t.id, 'a', t.clock.now())));
    expect(wins.filter(Boolean)).toHaveLength(1);
    expect((await t.store.loadRuns(t.id)).find((r) => r.stepId === 'a')).toMatchObject({ status: 'running', attempts: 1 });
    expect(await t.store.patch(t.id, 'a', { status: 'done', output: { x: 1 } }, ['pending'], t.clock.now())).toBe(false);
    expect(await t.store.patch(t.id, 'a', { status: 'done', output: { x: 1 } }, ['running'], t.clock.now())).toBe(true);
    await t.store.claim(t.id, 'b', t.clock.now());
    expect(await t.store.patch(t.id, 'b', { status: 'done' }, ['running'], t.clock.now())).toBe(true);
    const runs = await t.store.loadRuns(t.id);
    expect(runs.find((r) => r.stepId === 'a')).toMatchObject({ doneSeq: 1, output: { x: 1 } });
    expect(runs.find((r) => r.stepId === 'b')?.doneSeq).toBe(2);
  });

  it('due: retry po next_attempt_at, timeout po deadline_at, kompensacja dla instancji compensating', async () => {
    const t = setup([task('a'), task('b'), task('c')]);
    await t.init(['a', 'b', 'c']);
    const later = new Date(t.clock.now().getTime() + 60_000);
    await t.store.patch(t.id, 'a', { nextAttemptAt: later }, ['pending'], t.clock.now());
    await t.store.claim(t.id, 'b', t.clock.now());
    await t.store.patch(t.id, 'b', { status: 'waiting', deadlineAt: later }, ['running'], t.clock.now());
    const mine = (d: Awaited<ReturnType<typeof t.store.due>>) => d.filter((x) => x.instanceId === t.id);
    expect(mine(await t.store.due(t.clock.now()))).toEqual([]);
    expect(mine(await t.store.due(later)).sort((x, y) => String(x.stepId).localeCompare(String(y.stepId)))).toEqual([
      { instanceId: t.id, stepId: 'a', reason: 'retry' },
      { instanceId: t.id, stepId: 'b', reason: 'timeout' },
    ]);
    expect((await t.store.waiting()).filter((w) => w.instanceId === t.id)).toEqual([{ instanceId: t.id, stepId: 'b' }]);
    await t.store.setInstanceStatus(t.id, 'compensating');
    expect(mine(await t.store.due(t.clock.now()))).toContainEqual({ instanceId: t.id, stepId: null, reason: 'compensate' });
  });

  it('saga: porażka kompensuje wykonane kroki w odwrotnej kolejności, dziennik zdarzeń jest kompletny', async () => {
    const t = setup([task('a', comp('a')), task('b', { needs: ['a'], ...comp('b') }), task('c', { needs: ['b'], ...comp('c') }), task('x', { needs: ['a'] }), task('d', { needs: ['c', 'x'] })]);
    await t.start();
    await t.rt.complete(t.id, 'a');
    await t.rt.complete(t.id, 'b');
    await t.rt.complete(t.id, 'c');
    await t.rt.fail(t.id, 'x', 'rejected');
    expect(t.log.filter((l) => l.startsWith('comp:'))).toEqual(['comp:c', 'comp:b', 'comp:a']);
    expect(await t.statuses()).toMatchObject({ a: 'compensated', b: 'compensated', c: 'compensated', x: 'failed', d: 'skipped' });
    expect((await t.store.loadInstance(t.id))?.status).toBe('failed');
    const ev = await t.events();
    expect(ev[0]?.event).toBe('instance_started');
    expect(ev.filter((e) => e.event === 'step_compensated').map((e) => e.step_id)).toEqual(['c', 'b', 'a']);
    const seqs = ev.map((e) => Number(e.seq));
    expect([...seqs].sort((p, q) => p - q)).toEqual(seqs);
  });

  it('kompensacja jest idempotentna po ponownym fail i tick (stabilny klucz, brak duplikatów skutku)', async () => {
    const keys: string[] = [];
    const t = setup([task('a', comp('a')), task('b', { needs: ['a'] })], { compensate: async (c) => void keys.push(c.idempotencyKey) });
    await t.start();
    await t.rt.complete(t.id, 'a');
    await t.rt.fail(t.id, 'b');
    await t.rt.fail(t.id, 'b');
    await t.rt.tick();
    expect(keys).toEqual([`${t.id}:a:compensate`]);
    expect((await t.events()).filter((e) => e.event === 'step_compensated')).toHaveLength(1);
  });

  it('nieudana kompensacja kończy się compensation_failed i wpisem w dzienniku', async () => {
    const t = setup([task('a', comp('a')), task('b', { needs: ['a'], ...comp('b') }), task('c', { needs: ['b'] })], {
      compensate: async (c) => {
        if (c.stepId === 'b') throw new Error('x');
      },
    });
    await t.start();
    await t.rt.complete(t.id, 'a');
    await t.rt.complete(t.id, 'b');
    await t.rt.fail(t.id, 'c');
    expect(await t.statuses()).toMatchObject({ a: 'compensated', b: 'compensation_failed', c: 'failed' });
    expect((await t.events()).map((e) => e.event)).toContain('instance_failed_compensation_incomplete');
  });

  it('wznowienie po restarcie: nowy runtime na tej samej bazie wykrywa timeout i uruchamia sagę', async () => {
    const steps = [task('a', comp('a')), task('b', { needs: ['a'], timeout_s: 60 })];
    const t1 = setup(steps);
    await t1.start();
    await t1.rt.complete(t1.id, 'a');
    const log2: string[] = [];
    const rt2 = new WorkflowRuntime({
      store: new PgWorkflowStore(pool),
      clock: new FakeClock(new Date(t1.clock.now().getTime() + 61_000)),
      steps: async () => steps,
      executors: { assignTask: async () => undefined, requestApproval: async () => undefined, callDomain: async () => ({}), compensate: async (c) => void log2.push(c.stepId) },
    });
    await rt2.tick();
    expect(await t1.statuses()).toMatchObject({ a: 'compensated', b: 'failed' });
    expect(log2).toEqual(['a']);
    expect((await t1.store.loadInstance(t1.id))?.status).toBe('failed');
  });

  it('CHECK-i: nieznane statusy, zły step_id/error_code/zdarzenie i brak definicji są odrzucane; compensating dozwolony', async () => {
    const t = setup([task('a')]);
    await t.start();
    await expect(pool.query(`UPDATE process_instances SET status = 'dziwny' WHERE id = $1`, [t.id])).rejects.toThrow();
    await t.store.setInstanceStatus(t.id, 'compensating');
    expect((await t.store.loadInstance(t.id))?.status).toBe('compensating');
    await expect(pool.query(`UPDATE process_step_runs SET status = 'dziwny' WHERE instance_id = $1`, [t.id])).rejects.toThrow();
    await expect(pool.query(`INSERT INTO process_step_runs (instance_id, step_id, updated_at) VALUES ($1, 'Zly-Id', now())`, [t.id])).rejects.toThrow();
    await expect(pool.query(`UPDATE process_step_runs SET error_code = 'ZLY KOD' WHERE instance_id = $1`, [t.id])).rejects.toThrow();
    await expect(pool.query(`INSERT INTO process_step_events (instance_id, event, at) VALUES ($1, 'ZLE-ZDARZENIE', now())`, [t.id])).rejects.toThrow();
    await expect(t.store.initInstance({ instanceId: randomUUID(), definitionId: randomUUID(), correlationId: 'c', context: {}, stepIds: [], at: new Date() })).rejects.toThrow();
  });

  it('append-only: app_rw bez UPDATE/DELETE/TRUNCATE na process_step_events i bez DELETE/TRUNCATE na process_step_runs', async () => {
    const priv = async (tbl: string, p: string) => ((await pool.query(`SELECT has_table_privilege('app_rw', $1, $2) ok`, [tbl, p])).rows[0] as { ok: boolean }).ok;
    for (const p of ['UPDATE', 'DELETE', 'TRUNCATE']) expect(await priv('process_step_events', p), `events ${p}`).toBe(false);
    expect(await priv('process_step_events', 'INSERT')).toBe(true);
    for (const p of ['DELETE', 'TRUNCATE']) expect(await priv('process_step_runs', p), `runs ${p}`).toBe(false);
    for (const p of ['INSERT', 'UPDATE']) expect(await priv('process_step_runs', p), `runs ${p}`).toBe(true);

    const c = await pool.connect();
    try {
      await c.query('SET ROLE app_rw');
      await expect(c.query('UPDATE process_step_events SET event = $1', ['zmiana'])).rejects.toThrow(/permission denied/);
      await expect(c.query('DELETE FROM process_step_runs')).rejects.toThrow(/permission denied/);
      await c.query('RESET ROLE');
    } finally {
      c.release();
    }
  });
});
