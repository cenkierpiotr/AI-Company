import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { aggregateMetrics, type MetricRow } from '../../src/inbox/metrics.js';
import { InMemoryContentVault, InMemoryInboxStore, registerInboxRoutes, type InboxIdentity } from '../../src/inbox/index.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

const row = (o: Partial<MetricRow> = {}): MetricRow => ({
  zone: 'routine', shownAt: new Date(0), decidedAt: new Date(2000), expandedSections: 0,
  outcome: 'approved', controlItem: false, auditSample: false, ...o,
});

describe('aggregateMetrics', () => {
  it('pusty zbiór: zera i null mediany', () => {
    expect(aggregateMetrics([])).toMatchObject({ total: 0, median_decision_ms: null, edit_rate: 0, control: { shown: 0, caught: 0, missed: 0, hit_rate: null } });
  });
  it('mediana czasu decyzji (parzysta liczba = średnia środka), pomija wiersze bez shown_at', () => {
    const rows = [1000, 2000, 3000, 10000].map((ms) => row({ decidedAt: new Date(ms) }));
    rows.push(row({ shownAt: null }));
    expect(aggregateMetrics(rows).median_decision_ms).toBe(2500);
    expect(aggregateMetrics(rows).total).toBe(5);
  });
  it('odsetek edycji liczony tylko z pozycji niekontrolnych', () => {
    const rows = [row({ outcome: 'edited' }), row(), row(), row({ outcome: 'rejected' }), row({ controlItem: true, outcome: 'control_missed' })];
    expect(aggregateMetrics(rows).edit_rate).toBe(0.25);
  });
  it('trafienie pozycji kontrolnych: caught/(caught+missed)', () => {
    const rows = [row({ controlItem: true, outcome: 'control_caught' }), row({ controlItem: true, outcome: 'control_caught' }), row({ controlItem: true, outcome: 'control_missed' })];
    expect(aggregateMetrics(rows).control).toEqual({ shown: 3, caught: 2, missed: 1, hit_rate: 2 / 3 });
  });
  it('podział per strefa i próbki audytowe', () => {
    const m = aggregateMetrics([row({ zone: 'critical', decidedAt: new Date(4000) }), row(), row({ auditSample: true })]);
    expect(m.by_zone.critical).toMatchObject({ count: 1, median_decision_ms: 4000 });
    expect(m.by_zone.routine.count).toBe(2);
    expect(m.audit_samples).toBe(1);
  });
});

describe('API raportów: brak danych per osoba', () => {
  const ADMIN: InboxIdentity = { id: '11111111-1111-4111-8111-111111111111', role: 'admin' };
  const APPROVER: InboxIdentity = { id: '22222222-2222-4222-8222-222222222222', role: 'approver' };
  const clock = { now: () => new Date('2026-11-30T10:00:00Z'), nowMs: () => 0 };

  it('metryki zbiorcze nie zawierają person_id, approver_id ani żadnego uuid decydenta; tylko admin/compliance', async () => {
    const store = new InMemoryInboxStore(clock);
    const app = Fastify({ logger: false });
    registerInboxRoutes(app, {
      store, audit: new FakeAuditSink(), vault: new InMemoryContentVault(), clock, instanceId: 'x',
      authenticate: async (req) => ({ admin: ADMIN, approver: APPROVER }[String(req.headers['x-user'])]),
    });
    await store.enqueue({ intentId: randomUUID(), agentId: randomUUID(), type: 'intent.crm.send_email', requiresContentPreview: false });
    const item = store.snapshot()[0]!;
    await app.inject({ method: 'POST', url: `/api/v1/approvals/${item.id}/decision`, headers: { 'x-user': 'approver', 'idempotency-key': randomUUID() }, payload: { decision: 'approve' } });

    const forbidden = await app.inject({ method: 'GET', url: '/api/v1/inbox/metrics', headers: { 'x-user': 'approver' } });
    expect(forbidden.statusCode).toBe(403);
    const res = await app.inject({ method: 'GET', url: '/api/v1/inbox/metrics', headers: { 'x-user': 'admin' } });
    expect(res.statusCode).toBe(200);
    const text = res.body;
    expect(text).not.toMatch(/person_id|approver|actor|user_id/);
    expect(text).not.toContain(APPROVER.id);
    expect(res.json().total).toBe(1);
  });
});
