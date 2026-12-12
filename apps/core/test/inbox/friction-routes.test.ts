import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryContentVault, InMemoryInboxStore, registerInboxRoutes, type InboxIdentity } from '../../src/inbox/index.js';
import { BURST_THRESHOLD } from '../../src/inbox/friction.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

const APPROVER: InboxIdentity = { id: '22222222-2222-4222-8222-222222222222', role: 'approver' };
let t = 0;
const clock = { now: () => new Date(t), nowMs: () => t };

function setup(rng: () => number = () => 0.9) {
  const store = new InMemoryInboxStore(clock, { rng });
  const app = Fastify({ logger: false });
  registerInboxRoutes(app, { store, audit: new FakeAuditSink(), vault: new InMemoryContentVault(), clock, instanceId: 'x', authenticate: async () => APPROVER });
  return { store, app };
}
const seed = async (store: InMemoryInboxStore, type: string) => {
  await store.enqueue({ intentId: randomUUID(), agentId: randomUUID(), type, requiresContentPreview: false });
  return store.snapshot().at(-1)!;
};
const show = (app: ReturnType<typeof setup>['app'], id: string) => app.inject({ method: 'GET', url: `/api/v1/inbox/${id}/draft` });
const decide = (app: ReturnType<typeof setup>['app'], id: string, body: object) =>
  app.inject({ method: 'POST', url: `/api/v1/approvals/${id}/decision`, headers: { 'idempotency-key': randomUUID() }, payload: body });

describe('tarcie poznawcze: strefa critical', () => {
  let c: ReturnType<typeof setup>;
  beforeEach(() => { t = 1_000_000; c = setup(); });

  it('lista zawiera wymagania tarcia (bez ujawniania pozycji kontrolnych)', async () => {
    await seed(c.store, 'intent.payment.prepare');
    const list = (await c.app.inject({ method: 'GET', url: '/api/v1/inbox' })).json();
    expect(list.items[0].friction).toEqual({ min_dwell_ms: 3000, required_sections: 2 });
  });

  it('odmawia zatwierdzenia bez 2 sekcji i bez 3 s od pokazania', async () => {
    const item = await seed(c.store, 'intent.payment.prepare');
    await show(c.app, item.id);
    t += 1000;
    const res = await decide(c.app, item.id, { decision: 'approve', expanded_sections: 1 });
    expect(res.statusCode).toBe(400);
    expect(JSON.stringify(res.json())).toMatch(/expanded_sections/);
    expect(JSON.stringify(res.json())).toMatch(/dwell/);
    expect(c.store.snapshot()[0]!.status).toBe('pending');
  });

  it('odmawia, gdy pozycji nigdy nie pokazano (brak shown_at)', async () => {
    const item = await seed(c.store, 'intent.payment.prepare');
    t += 60_000;
    expect((await decide(c.app, item.id, { decision: 'approve', expanded_sections: 2 })).statusCode).toBe(400);
  });

  it('przepuszcza po 2 sekcjach i 3 s; zapisuje metrykę', async () => {
    const item = await seed(c.store, 'intent.payment.prepare');
    await show(c.app, item.id);
    t += 3000;
    const res = await decide(c.app, item.id, { decision: 'approve', expanded_sections: 2 });
    expect(res.statusCode).toBe(200);
    expect(c.store.metrics).toHaveLength(1);
    expect(c.store.metrics[0]).toMatchObject({ expandedSections: 2, outcome: 'approved', zone: 'critical' });
    expect(c.store.metrics[0]!.decidedAt.getTime() - c.store.metrics[0]!.shownAt!.getTime()).toBe(3000);
  });

  it('rutyna bez tarcia', async () => {
    const item = await seed(c.store, 'intent.crm.send_email');
    expect((await decide(c.app, item.id, { decision: 'approve' })).statusCode).toBe(200);
  });
});

describe('seria zatwierdzeń wymaga powodu', () => {
  it('po BURST_THRESHOLD zatwierdzeniach w oknie kolejne approve bez powodu jest odrzucone', async () => {
    t = 5_000_000;
    const c = setup();
    for (let i = 0; i < BURST_THRESHOLD; i++) {
      const it = await seed(c.store, 'intent.crm.send_email');
      expect((await decide(c.app, it.id, { decision: 'approve' })).statusCode).toBe(200);
      t += 500;
    }
    const next = await seed(c.store, 'intent.crm.send_email');
    const bad = await decide(c.app, next.id, { decision: 'approve' });
    expect(bad.statusCode).toBe(400);
    expect(JSON.stringify(bad.json())).toMatch(/reason/);
    expect((await decide(c.app, next.id, { decision: 'approve', reason: 'Sprawdzone w CRM' })).statusCode).toBe(200);
  });
});

describe('losowy audyt próbek', () => {
  it('rng < 0.05 oznacza rutynę jako audit_sample i wymaga pełnej weryfikacji', async () => {
    t = 1_000_000;
    const c = setup(() => 0.01);
    const item = await seed(c.store, 'intent.crm.send_email');
    expect(c.store.snapshot()[0]!.auditSample).toBe(true);
    expect((await decide(c.app, item.id, { decision: 'approve', expanded_sections: 0 })).statusCode).toBe(400);
  });
  it('rng >= 0.05: brak próbki', async () => {
    const c = setup(() => 0.5);
    await seed(c.store, 'intent.crm.send_email');
    expect(c.store.snapshot()[0]!.auditSample).toBe(false);
  });
});
