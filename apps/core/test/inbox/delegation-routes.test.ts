import { FakeClock } from '@acos/testing';
import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { InMemoryContentVault, InMemoryInboxStore, registerInboxRoutes, type InboxIdentity } from '../../src/inbox/index.js';
import { DelegationService, InMemoryDelegationStore } from '../../src/org/delegation.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

const APPROVER: InboxIdentity = { id: '22222222-2222-4222-8222-222222222222', role: 'approver' };
const DEPUTY: InboxIdentity = { id: '33333333-3333-4333-8333-333333333333', role: 'viewer' };
const WHO: Record<string, InboxIdentity> = { approver: APPROVER, deputy: DEPUTY };
const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const T0 = new Date('2026-12-01T08:00:00Z');

function setup() {
  const clock = new FakeClock(T0);
  const store = new InMemoryInboxStore(clock);
  const audit = new FakeAuditSink();
  const delegations = new DelegationService({
    store: new InMemoryDelegationStore(),
    clock,
    audit,
    directory: {
      kindOf: async () => 'human',
      roleOf: async (id) => (id === APPROVER.id ? 'approver' : id === DEPUTY.id ? 'viewer' : null),
    },
  });
  const app = Fastify({ logger: false });
  registerInboxRoutes(app, {
    store, audit, vault: new InMemoryContentVault(), clock, delegations, instanceId: 'test',
    authenticate: async (req) => WHO[String(req.headers['x-user'] ?? '')],
  });
  return { clock, store, audit, delegations, app };
}

async function seedItem(store: InMemoryInboxStore) {
  const intentId = randomUUID();
  await store.enqueue({ intentId, agentId: randomUUID(), type: 'intent.crm.send_email', requiresContentPreview: false });
  return store.snapshot().find((i) => i.intentId === intentId)!;
}

const decide = (app: ReturnType<typeof setup>['app'], id: string, user: string) =>
  app.inject({
    method: 'POST',
    url: `/api/v1/approvals/${id}/decision`,
    headers: { 'x-user': user, 'idempotency-key': randomUUID() },
    payload: { decision: 'approve', expanded_sections: 5 },
  });

describe('inbox z delegacja', () => {
  it('zastepca bez roli: 403 bez delegacji, 200 z aktywna, audyt uzycia', async () => {
    const { app, store, delegations, audit } = setup();
    const item = await seedItem(store);
    expect((await decide(app, item.id, 'deputy')).statusCode).toBe(403);
    await delegations.create({
      fromPersonId: APPROVER.id, toPersonId: DEPUTY.id, scope: 'all', reasonCode: 'vacation', createdBy: ADMIN_ID,
      validFrom: T0, validTo: new Date(T0.getTime() + 24 * 3600_000),
    });
    const res = await decide(app, item.id, 'deputy');
    expect(res.statusCode).toBe(200);
    const used = audit.entries.filter((e) => e.action === 'inbox.delegation.used');
    expect(used).toHaveLength(1);
    expect(used[0]?.meta).toMatchObject({ subject_id: APPROVER.id, approval_id: item.id });
    expect(used[0]?.actor.id).toBe(DEPUTY.id);
  });

  it('po wygasnieciu delegacji (FakeClock) zastepca znowu dostaje 403', async () => {
    const { app, store, delegations, clock } = setup();
    const item = await seedItem(store);
    await delegations.create({
      fromPersonId: APPROVER.id, toPersonId: DEPUTY.id, scope: 'all', reasonCode: 'vacation', createdBy: ADMIN_ID,
      validFrom: T0, validTo: new Date(T0.getTime() + 3600_000),
    });
    clock.advance(2 * 3600_000);
    expect((await decide(app, item.id, 'deputy')).statusCode).toBe(403);
  });

  it('delegacja ze zakresem critical nie pozwala na pozycje routine', async () => {
    const { app, store, delegations } = setup();
    const item = await seedItem(store); // routine
    await delegations.create({
      fromPersonId: APPROVER.id, toPersonId: DEPUTY.id, scope: 'critical', reasonCode: 'vacation', createdBy: ADMIN_ID,
      validFrom: T0, validTo: new Date(T0.getTime() + 3600_000),
    });
    expect((await decide(app, item.id, 'deputy')).statusCode).toBe(403);
  });

  it('wlasny approver dziala jak dotad i nie zostawia wpisu uzycia delegacji', async () => {
    const { app, store, audit } = setup();
    const item = await seedItem(store);
    expect((await decide(app, item.id, 'approver')).statusCode).toBe(200);
    expect(audit.entries.some((e) => e.action === 'inbox.delegation.used')).toBe(false);
  });
});
