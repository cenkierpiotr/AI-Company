import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { denyAllGate, type PromotionGate } from '../../src/policy/admin-set.js';
import { registerPolicyAdminRoute } from '../../src/policy/routes.js';
import type { AdminIdentity } from '../../src/safety/routes.js';
import { FakePolicies } from './policy-fakes.js';

const AGENT = '22222222-2222-4222-8222-222222222222';

function build(who: AdminIdentity | undefined, gate: PromotionGate = denyAllGate) {
  const app = Fastify();
  const policies = new FakePolicies();
  const audit = new FakeAuditSink();
  registerPolicyAdminRoute(app, {
    reader: policies, writer: policies, gate, audit,
    authenticate: async () => who,
  });
  return { app, policies, audit };
}
const body = (over: Record<string, unknown> = {}) => ({
  scope: 'agent', target_id: AGENT, effective_autonomy: 2, max_autonomy: 4, reason: 'pilotaż', ...over,
});
const admin: AdminIdentity = { id: '11111111-1111-4111-8111-111111111111', role: 'admin' };

describe('POST /admin/policies', () => {
  it('401 bez uwierzytelnienia', async () => {
    const { app } = build(undefined);
    const res = await app.inject({ method: 'POST', url: '/admin/policies', payload: body() });
    expect(res.statusCode).toBe(401);
  });

  it.each(['viewer', 'approver'] as const)('403 dla roli %s', async (role) => {
    const { app, policies } = build({ id: admin.id, role });
    const res = await app.inject({ method: 'POST', url: '/admin/policies', payload: body() });
    expect(res.statusCode).toBe(403);
    expect(policies.writes).toBe(0);
  });

  it('200 dla admina i zapis wiersza', async () => {
    const { app, policies } = build(admin);
    const res = await app.inject({ method: 'POST', url: '/admin/policies', payload: body() });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, scope: 'agent', target_id: AGENT, effective_autonomy: 2 });
    expect((await policies.get('agent', AGENT))?.effectiveAutonomy).toBe(2);
  });

  it('403 dla L3 bez zielonej bramki, 200 gdy zielona', async () => {
    const denied = build(admin);
    const r1 = await denied.app.inject({ method: 'POST', url: '/admin/policies', payload: body({ effective_autonomy: 3 }) });
    expect(r1.statusCode).toBe(403);
    const ok = build(admin, { isGreen: async () => true });
    const r2 = await ok.app.inject({ method: 'POST', url: '/admin/policies', payload: body({ effective_autonomy: 3 }) });
    expect(r2.statusCode).toBe(200);
  });

  it.each([
    ['pusty powód', { reason: '' }],
    ['zły scope', { scope: 'global' }],
    ['poziom 5', { effective_autonomy: 5 }],
    ['agent bez target_id', { target_id: undefined }],
    ['instance z target_id', { scope: 'instance' }],
    ['dodatkowe pole', { extra: 1 }],
  ])('400 dla: %s', async (_n, over) => {
    const { app, policies } = build(admin);
    const res = await app.inject({ method: 'POST', url: '/admin/policies', payload: body(over) });
    expect(res.statusCode).toBe(400);
    expect(policies.writes).toBe(0);
  });
});
