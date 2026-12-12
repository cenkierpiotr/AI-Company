import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { InMemoryBaselineStore } from '../../src/metrics/baseline.js';
import { InMemoryProcessMetricsStore } from '../../src/metrics/process-metrics.js';
import { registerMetricsRoutes } from '../../src/metrics/routes.js';
import type { AdminIdentity } from '../../src/safety/routes.js';

const mk = (who: AdminIdentity | undefined) => {
  const app = Fastify();
  const baseline = new InMemoryBaselineStore();
  const metrics = new InMemoryProcessMetricsStore();
  registerMetricsRoutes(app, { baseline, metrics, authenticate: async () => who });
  return { app, baseline, metrics };
};
const admin: AdminIdentity = { id: '11111111-1111-4111-8111-111111111111', role: 'admin' };

describe('trasy metryk ekonomii', () => {
  it('401 bez sesji, 403 dla approvera', async () => {
    expect((await mk(undefined).app.inject({ method: 'GET', url: '/api/v1/metrics/economics' })).statusCode).toBe(401);
    const r = await mk({ id: admin.id, role: 'approver' }).app.inject({ method: 'GET', url: '/api/v1/metrics/economics' });
    expect(r.statusCode).toBe(403);
  });

  it('import CSV i raport z baza', async () => {
    const { app, metrics } = mk(admin);
    const csv = 'invoice_ref,started_at,finished_at,person,steps\nF-1,2026-12-01T08:00:00Z,2026-12-01T08:02:00Z,P1,';
    const imp = await app.inject({ method: 'POST', url: '/api/v1/metrics/baseline', payload: { csv } });
    expect(imp.statusCode).toBe(200);
    expect(imp.json()).toMatchObject({ imported: 1 });
    await metrics.upsert({
      invoiceId: '33333333-3333-4333-8333-333333333333',
      tokensIn: 0,
      tokensOut: 0,
      tokenCostMinor: 12,
      infraCostMinor: 0,
      humanSeconds: 30,
      decisions: 1,
      edited: false,
    });
    const res = await app.inject({ method: 'GET', url: '/api/v1/metrics/economics' });
    const body = res.json();
    expect(body.report.invoices).toBe(1);
    expect(body.report.timeSavedVsBaseline).toBeCloseTo(0.75);
    expect(body.baseline).toMatchObject({ count: 1, meetsMinimum: false });
  });

  it('zly naglowek CSV daje 400', async () => {
    const res = await mk(admin).app.inject({ method: 'POST', url: '/api/v1/metrics/baseline', payload: { csv: 'a,b\n1,2' } });
    expect(res.statusCode).toBe(400);
  });
});
