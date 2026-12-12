import { FakeClock } from '@acos/testing';
import { parseEnvelope } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { InMemoryProcessStore, ProcessEngine, type ProcessDefinition } from '../../src/process/engine.js';
import { FakeInboxSink } from '../../src/policy/engine.js';

const AGENT = '11111111-1111-4111-8111-111111111111';
const def: ProcessDefinition = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'nowy-lead',
  dsl: { trigger: { event_type: 'crm.lead.*' }, steps: [{ kind: 'assign_task', agent_id: AGENT, task_type: 'qualify_lead' }] },
};

const env = (over: Record<string, unknown> = {}) =>
  parseEnvelope({
    id: `urn:uuid:${randomUUID()}`,
    instance: 'acme',
    spec_version: '1.0',
    schema_version: '1.0.0',
    type: 'crm.lead.created',
    source: 'webhook:stripe',
    actor: { kind: 'system', id: 'ingest' },
    intent_id: `urn:uuid:${randomUUID()}`,
    causation_depth: 0,
    correlation_id: `urn:uuid:${randomUUID()}`,
    causation_id: `urn:uuid:${randomUUID()}`,
    idempotency_key: `k-${randomUUID()}`,
    ts: '2026-11-30T10:00:00.000Z',
    taint: { level: 'untrusted', sources: ['webhook:stripe'] },
    payload: { lead: 'x' },
    ...over,
  });

function setup(defs: ProcessDefinition[] = [def]) {
  const store = new InMemoryProcessStore(defs);
  const inbox = new FakeInboxSink();
  const clock = new FakeClock(new Date('2026-11-30T10:00:00Z'));
  return { store, inbox, engine: new ProcessEngine({ store, inbox, clock }) };
}

describe('ProcessEngine v0', () => {
  it('tworzy instancję procesu i zadanie assign_task', async () => {
    const { engine, store } = setup();
    const r = await engine.handle(env());
    expect(r.status).toBe('created');
    expect(store.instances).toHaveLength(1);
    expect(store.tasks).toHaveLength(1);
    expect(store.tasks[0]).toMatchObject({ agentId: AGENT, type: 'qualify_lead', taint: 'untrusted' });
  });

  it('to samo zdarzenie dwa razy nie tworzy duplikatu (at-least-once)', async () => {
    const { engine, store } = setup();
    const e = env();
    await engine.handle(e);
    expect((await engine.handle(e)).status).toBe('duplicate');
    expect(store.instances).toHaveLength(1);
    expect(store.tasks).toHaveLength(1);
  });

  it('zdarzenie bez pasującej definicji kończy się no_match', async () => {
    const { engine, store } = setup();
    expect((await engine.handle(env({ type: 'finance.invoice.paid' }))).status).toBe('no_match');
    expect(store.instances).toHaveLength(0);
  });

  it('dopasowanie dokładne typu zdarzenia', async () => {
    const exact: ProcessDefinition = { ...def, dsl: { ...def.dsl, trigger: { event_type: 'crm.lead.created' } } };
    const { engine } = setup([exact]);
    expect((await engine.handle(env({ type: 'crm.lead.updated' }))).status).toBe('no_match');
    expect((await engine.handle(env())).status).toBe('created');
  });

  it('causation_depth powyżej 5 tworzy pozycję inboxu i nie tworzy instancji', async () => {
    const { engine, store, inbox } = setup();
    const e = { ...env(), causation_depth: 6 };
    const r = await engine.handle(e);
    expect(r.status).toBe('depth_exceeded');
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0]?.type).toBe('depth_exceeded');
    expect(store.instances).toHaveLength(0);
  });

  it('causation_depth równe 5 jest jeszcze przetwarzane', async () => {
    const { engine } = setup();
    expect((await engine.handle(env({ causation_depth: 5 }))).status).toBe('created');
  });

  it('available_at zadania respektuje ciszę nocną', async () => {
    const store = new InMemoryProcessStore([def]);
    const clock = new FakeClock(new Date('2026-11-30T20:00:00Z'));
    const engine = new ProcessEngine({
      store,
      inbox: new FakeInboxSink(),
      clock,
      nightMode: { enabled: true, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' },
    });
    await engine.handle(env());
    expect(store.tasks[0]?.availableAt.toISOString()).toBe('2026-12-01T05:55:00.000Z');
  });
});
