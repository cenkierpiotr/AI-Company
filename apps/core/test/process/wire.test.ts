import { FakeClock } from '@acos/testing';
import type { ProcessStep } from '@acos/contracts';
import { describe, expect, it } from 'vitest';
import { InMemoryWorkflowStore, WorkflowRuntime, createWorkflow, deterministicInstanceId, draftExecutors, isWorkflowEnabled } from '../../src/process/index.js';
import type { AuditPool } from '../../src/audit/pool.js';

const DEF = '33333333-3333-4333-8333-333333333333';
const steps = [
  { kind: 'assign_task', id: 'a', agent: 'ag', task_type: 't.a' },
  { kind: 'call_domain', id: 'b', domain: 'billing', action: 'draft_invoice', mode: 'draft', needs: ['a'] },
] as unknown as ProcessStep[];
const pool = {} as unknown as AuditPool;
const clock = new FakeClock(new Date('2026-12-07T10:00:00Z'));
const definitions = async () => [{ id: DEF, dsl: { trigger: { event_type: 'x.*' }, steps } }] as never;

describe('wire silnika DAG (W7)', () => {
  it('flaga: domyslnie wylaczona, wlacza tylko jawne 1', () => {
    expect(isWorkflowEnabled({})).toBe(false);
    expect(isWorkflowEnabled({ ACOS_WORKFLOW_ENABLED: '0' })).toBe(false);
    expect(isWorkflowEnabled({ ACOS_WORKFLOW_ENABLED: 'true' })).toBe(false);
    expect(isWorkflowEnabled({ ACOS_WORKFLOW_ENABLED: '1' })).toBe(true);
    expect(createWorkflow({ pool, clock, env: {}, definitions })).toBeUndefined();
  });

  it('wlaczony: runtime w trybie draft przechodzi caly DAG po complete, bez skutkow zewnetrznych', async () => {
    const store = new InMemoryWorkflowStore();
    const w = createWorkflow({ pool, clock, env: { ACOS_WORKFLOW_ENABLED: '1' }, definitions, store });
    expect(w?.runtime).toBeInstanceOf(WorkflowRuntime);
    const id = deterministicInstanceId('evt-1', DEF);
    expect(await w!.runtime.start({ instanceId: id, definitionId: DEF, correlationId: 'corr-12345678' }, steps)).toBe('created');
    expect((await store.loadRuns(id)).find((r) => r.stepId === 'a')?.status).toBe('waiting');
    await w!.runtime.complete(id, 'a');
    const b = (await store.loadRuns(id)).find((r) => r.stepId === 'b');
    expect(b).toMatchObject({ status: 'done', output: { draft: true } });
    expect((await store.loadInstance(id))?.status).toBe('done');
  });

  it('steps z definicji: nieznana definicja nie przerywa ticka ani advance', async () => {
    const store = new InMemoryWorkflowStore();
    const w = createWorkflow({ pool, clock, env: { ACOS_WORKFLOW_ENABLED: '1' }, definitions, store })!;
    await expect(w.runtime.tick()).resolves.toBeUndefined();
    await expect(w.runtime.advance('44444444-4444-4444-8444-444444444444')).resolves.toBeUndefined();
  });

  it('draftExecutors: call_domain zwraca znacznik szkicu, zadania nic nie robia', async () => {
    const e = draftExecutors();
    const c = { instanceId: 'i', stepId: 's', correlationId: 'c', attempt: 1, idempotencyKey: 'k' };
    expect(await e.callDomain({ ...c, domain: 'd', action: 'a', context: {} })).toEqual({ draft: true });
    await expect(e.assignTask({ ...c, agentId: 'a', taskType: 't' })).resolves.toBeUndefined();
  });
});
