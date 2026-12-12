import { FakeClock } from '@acos/testing';
import { ProcessDslSchema, type ProcessStep, type StepCompensation } from '@acos/contracts';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import {
  InMemoryWorkflowStore,
  WorkflowRuntime,
  deterministicInstanceId,
  evaluateCondition,
  isGraphDefinition,
  type StepCall,
  type StepExecutors,
} from '../../src/process/workflow.js';

const task = (id: string, extra: Record<string, unknown> = {}): ProcessStep => ({ kind: 'assign_task', id, agent: 'ag', task_type: `t.${id}`, ...extra }) as ProcessStep;

function setup(steps: ProcessStep[], over: Partial<StepExecutors> = {}) {
  const store = new InMemoryWorkflowStore();
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const log: string[] = [];
  const executors: StepExecutors = {
    assignTask: async (c) => void log.push(`assign:${c.stepId}`),
    requestApproval: async (c) => void log.push(`approval:${c.stepId}`),
    callDomain: async (c) => {
      log.push(`domain:${c.stepId}`);
      return { amount: 150 };
    },
    compensate: async (c: StepCall & { compensation: StepCompensation }) => void log.push(`comp:${c.stepId}`),
    ...over,
  };
  const rt = new WorkflowRuntime({ store, clock, executors, steps: async () => steps });
  const id = deterministicInstanceId('evt-1', 'def-1');
  const start = (context: Record<string, unknown> = {}) => rt.start({ instanceId: id, definitionId: 'def-1', correlationId: 'corr-12345678', context }, steps);
  const statuses = async () => Object.fromEntries((await store.loadRuns(id)).map((r) => [r.stepId, r.status]));
  return { store, clock, log, rt, id, start, statuses };
}

describe('WorkflowRuntime: DAG', () => {
  it('niezalezne galezie startuja rownolegle, join czeka na obie', async () => {
    const t = setup([task('a'), task('b', { needs: ['a'] }), task('c', { needs: ['a'] }), task('d', { needs: ['b', 'c'] })]);
    await t.start();
    expect(t.log).toEqual(['assign:a']);
    await t.rt.complete(t.id, 'a');
    expect(t.log.slice(1).sort()).toEqual(['assign:b', 'assign:c']);
    await t.rt.complete(t.id, 'b');
    expect(t.log).not.toContain('assign:d');
    await t.rt.complete(t.id, 'c');
    expect(t.log).toContain('assign:d');
    await t.rt.complete(t.id, 'd');
    expect((await t.store.loadInstance(t.id))?.status).toBe('done');
  });

  it('start jest idempotentny (to samo zdarzenie)', async () => {
    const t = setup([task('a')]);
    expect(await t.start()).toBe('created');
    expect(await t.start()).toBe('duplicate');
    expect(t.log).toEqual(['assign:a']);
  });

  it('branch wybiera galaz, druga jest pomijana, join po obu dziala', async () => {
    const br = { kind: 'branch', id: 'br', condition: { field: 'context.amount', op: 'gt', value: 100 }, on_true: ['big'], on_false: ['small'] } as ProcessStep;
    const t = setup([br, task('big', { needs: ['br'] }), task('small', { needs: ['br'] }), task('end', { needs: ['big', 'small'] })]);
    await t.start({ amount: 500 });
    expect(await t.statuses()).toMatchObject({ br: 'done', big: 'waiting', small: 'skipped' });
    await t.rt.complete(t.id, 'big');
    expect(t.log).toContain('assign:end');
    await t.rt.complete(t.id, 'end');
    expect((await t.store.loadInstance(t.id))?.status).toBe('done');
  });

  it('call_domain (szkic) i warunek na wyniku kroku', async () => {
    const br = { kind: 'branch', id: 'br', condition: { field: 'calc.amount', op: 'eq', value: 150 }, on_true: ['yes'], on_false: [] } as ProcessStep;
    const calc = { kind: 'call_domain', id: 'calc', domain: 'billing', action: 'draft_invoice', mode: 'draft' } as ProcessStep;
    const t = setup([calc, { ...br, needs: ['calc'] } as ProcessStep, task('yes', { needs: ['br'] })]);
    await t.start();
    expect((await t.statuses())['yes']).toBe('waiting');
  });

  it('approval i wait_event czekaja na sygnal; deliverEvent dopasowuje wzorzec', async () => {
    const t = setup([{ kind: 'approval', id: 'ap', intent_type: 'intent.x.y' } as ProcessStep, { kind: 'wait_event', id: 'we', event_type: 'evt.ship.*', needs: ['ap'] } as ProcessStep]);
    await t.start();
    expect(t.log).toEqual(['approval:ap']);
    await t.rt.complete(t.id, 'ap');
    expect(await t.rt.deliverEvent('evt.other.x')).toBe(0);
    expect(await t.rt.deliverEvent('evt.ship.done')).toBe(1);
    expect((await t.store.loadInstance(t.id))?.status).toBe('done');
  });

  it('evaluateCondition: operatory', () => {
    expect(evaluateCondition({ field: 'context.a.b', op: 'exists' }, { a: { b: 1 } }, {})).toBe(true);
    expect(evaluateCondition({ field: 's.x', op: 'neq', value: 1 }, {}, { s: { x: 2 } })).toBe(true);
    expect(evaluateCondition({ field: 's.x', op: 'lt', value: 1 }, {}, { s: { x: 2 } })).toBe(false);
  });
});

describe('WorkflowRuntime: retry i timeouty', () => {
  it('retry z backoffem, potem sukces', async () => {
    let calls = 0;
    const t = setup([task('a', { retry: { max_attempts: 3, backoff_s: 30 } })], {
      assignTask: async () => {
        calls++;
        if (calls < 3) throw new Error('boom');
      },
    });
    await t.start();
    expect(calls).toBe(1);
    expect((await t.statuses())['a']).toBe('pending');
    await t.rt.tick();
    expect(calls).toBe(1);
    t.clock.advance(31_000);
    await t.rt.tick();
    expect(calls).toBe(2);
    t.clock.advance(31_000);
    await t.rt.tick();
    expect(calls).toBe(3);
    expect((await t.statuses())['a']).toBe('waiting');
    expect(t.store.events.filter((e) => e.event === 'retry_scheduled')).toHaveLength(2);
  });

  it('timeout kroku oczekujacego konczy sie porazka i saga', async () => {
    const t = setup([task('a', { compensate: { kind: 'assign_task', agent: 'ag', task_type: 'undo.a' } }), task('b', { needs: ['a'], timeout_s: 60 })]);
    await t.start();
    await t.rt.complete(t.id, 'a');
    t.clock.advance(61_000);
    await t.rt.tick();
    expect(await t.statuses()).toMatchObject({ a: 'compensated', b: 'failed' });
    expect(t.log).toContain('comp:a');
    expect((await t.store.loadInstance(t.id))?.status).toBe('failed');
  });
});

describe('WorkflowRuntime: saga (kompensacje)', () => {
  const comp = (id: string) => ({ compensate: { kind: 'assign_task', agent: 'ag', task_type: `undo.${id}` } });

  it('porazka kroku kompensuje wykonane w odwrotnej kolejnosci i anuluje galezie w toku', async () => {
    const t = setup([task('a', comp('a')), task('b', { needs: ['a'], ...comp('b') }), task('c', { needs: ['b'], ...comp('c') }), task('x', { needs: ['a'] }), task('d', { needs: ['c', 'x'] })]);
    await t.start();
    await t.rt.complete(t.id, 'a');
    await t.rt.complete(t.id, 'b');
    await t.rt.complete(t.id, 'c');
    await t.rt.fail(t.id, 'x', 'rejected');
    expect(t.log.filter((l) => l.startsWith('comp:'))).toEqual(['comp:c', 'comp:b', 'comp:a']);
    expect(await t.statuses()).toMatchObject({ a: 'compensated', b: 'compensated', c: 'compensated', x: 'failed', d: 'skipped' });
    expect((await t.store.loadInstance(t.id))?.status).toBe('failed');
    expect(t.store.events.some((e) => e.event === 'step_compensated' && e.stepId === 'c')).toBe(true);
  });

  it('kompensacja jest idempotentna: powtorne fail/tick nie dubluje skutkow, klucz stabilny', async () => {
    const keys: string[] = [];
    const t = setup([task('a', comp('a')), task('b', { needs: ['a'] })], { compensate: async (c) => void keys.push(c.idempotencyKey) });
    await t.start();
    await t.rt.complete(t.id, 'a');
    await t.rt.fail(t.id, 'b');
    await t.rt.fail(t.id, 'b');
    await t.rt.tick();
    expect(keys).toEqual([`${t.id}:a:compensate`]);
  });

  it('nieudana kompensacja jest odnotowana w audycie, reszta idzie dalej', async () => {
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
    expect(t.store.events.map((e) => e.event)).toContain('instance_failed_compensation_incomplete');
  });
});

describe('zgodnosc wsteczna', () => {
  it('prosty lancuch assign_task nie jest definicja grafowa; approval/retry/needs sa', () => {
    expect(isGraphDefinition([{ kind: 'assign_task', agent_id: 'a', task_type: 't' } as ProcessStep])).toBe(false);
    expect(isGraphDefinition([{ kind: 'approval' } as ProcessStep])).toBe(true);
    expect(isGraphDefinition([task('a', { retry: { max_attempts: 2, backoff_s: 0 } })])).toBe(true);
  });

  it('wszystkie processes/*.yaml przechodza walidacje DSL v2', () => {
    const dir = join(import.meta.dirname, '../../../../processes');
    const files = readdirSync(dir).filter((f) => f.endsWith('.yaml'));
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) {
      const y = parse(readFileSync(join(dir, f), 'utf8')) as { trigger: unknown; steps: unknown };
      const r = ProcessDslSchema.safeParse({ trigger: y.trigger, steps: y.steps });
      expect(r.success, `${f}: ${r.success ? '' : r.error.message}`).toBe(true);
    }
  });
});
