import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { InMemoryContentVault, InMemoryInboxStore, registerInboxRoutes, type InboxIdentity } from '../../src/inbox/index.js';
import { buildControlItem, maybeInjectControl, CONTROL_RATE } from '../../src/inbox/control-items.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

const APPROVER: InboxIdentity = { id: '22222222-2222-4222-8222-222222222222', role: 'approver' };
const t = Date.parse('2026-11-30T10:00:00Z');
const clock = { now: () => new Date(t), nowMs: () => t };

function setup() {
  const store = new InMemoryInboxStore(clock);
  const audit = new FakeAuditSink();
  const app = Fastify({ logger: false });
  registerInboxRoutes(app, {
    store, audit, vault: new InMemoryContentVault(), clock, instanceId: 'x',
    authenticate: async () => APPROVER,
  });
  return { store, audit, app };
}

describe('pozycje kontrolne', () => {
  it('buildControlItem ma celowy błąd i flagę control', () => {
    const it = buildControlItem(() => 0.1, randomUUID());
    expect(it.control).toBe(true);
    expect(it.type).toBe('intent.crm.send_email');
    expect(it.payload).toBeDefined();
  });

  it('maybeInjectControl wstrzykuje tylko poniżej progu', async () => {
    const { store } = setup();
    expect(await maybeInjectControl(store, () => CONTROL_RATE, randomUUID())).toBe(false);
    expect(await maybeInjectControl(store, () => 0, randomUUID())).toBe(true);
    expect(store.snapshot()).toHaveLength(1);
  });

  it('decyzja o pozycji kontrolnej NIGDY nie trafia do outboxa (nie wychodzi na zewnątrz)', async () => {
    const { store, app } = setup();
    await store.enqueue(buildControlItem(() => 0.1, randomUUID()));
    const item = store.snapshot()[0]!;
    const res = await app.inject({
      method: 'POST', url: `/api/v1/approvals/${item.id}/decision`,
      headers: { 'idempotency-key': randomUUID() }, payload: { decision: 'approve' },
    });
    expect(res.statusCode).toBe(200);
    expect(store.outbox).toHaveLength(0);
  });

  it('zwykła pozycja po decyzji trafia do outboxa (kontrola testu)', async () => {
    const { store, app } = setup();
    await store.enqueue({ intentId: randomUUID(), agentId: randomUUID(), type: 'intent.crm.send_email', requiresContentPreview: false });
    const item = store.snapshot()[0]!;
    await app.inject({ method: 'POST', url: `/api/v1/approvals/${item.id}/decision`, headers: { 'idempotency-key': randomUUID() }, payload: { decision: 'approve' } });
    expect(store.outbox).toHaveLength(1);
  });

  it('pozycja kontrolna jest oznaczona w audycie, a API jej nie zdradza', async () => {
    const { store, app, audit } = setup();
    await store.enqueue(buildControlItem(() => 0.1, randomUUID()));
    const item = store.snapshot()[0]!;
    const list = await app.inject({ method: 'GET', url: '/api/v1/inbox' });
    expect(JSON.stringify(list.json())).not.toMatch(/control|audit_sample/);
    await app.inject({ method: 'POST', url: `/api/v1/approvals/${item.id}/decision`, headers: { 'idempotency-key': randomUUID() }, payload: { decision: 'reject', reason: 'błędny adresat' } });
    const entry = audit.entries.find((e) => e.action === 'inbox.approval.decided');
    expect(entry?.meta).toMatchObject({ control_item: true });
  });
});
