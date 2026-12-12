import { FakeClock } from '@acos/testing';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import {
  FakeAlertSink, InMemoryIncidentSink, InMemoryInternalCommStore, InternalCommService,
  type Party, type SendRequest,
} from '../../src/internal-comm/index.js';

export const A: Party = { kind: 'agent', id: 'agent-a' };
export const B: Party = { kind: 'agent', id: 'agent-b' };
export const H: Party = { kind: 'human', id: 'human-1' };
export const THREAD = 'thread-1';

export async function setup(maxSetting: number | null = null) {
  const store = new InMemoryInternalCommStore();
  const audit = new FakeAuditSink();
  const incidents = new InMemoryIncidentSink();
  const alerts = new FakeAlertSink();
  const clock = new FakeClock(new Date('2026-11-30T10:00:00Z'));
  await store.createThread({ id: THREAD, subject: 'Test', teamId: null, createdBy: H.id });
  for (const p of [A, B, H]) await store.addParticipant(THREAD, p);
  const svc = new InternalCommService({ store, audit, incidents, alerts, clock, maxDepthSetting: async () => maxSetting });
  let n = 0;
  const req = (over: Partial<SendRequest> & Pick<SendRequest, 'sender' | 'recipient' | 'causationId'>): SendRequest => ({
    messageId: `m-${String((n += 1))}`, threadId: THREAD, taintSources: ['human:op'], correlationId: 'c-1', ...over,
  });
  return { store, audit, incidents, alerts, svc, req };
}
