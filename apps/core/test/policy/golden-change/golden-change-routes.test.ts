import Fastify, { type FastifyInstance } from 'fastify';
import { GOLDEN_RULES_CATALOG, GoldenRuleSchema, type GoldenRule } from '@acos/contracts';
import { describe, expect, it } from 'vitest';
import {
  GoldenChangeService,
  type GoldenChangeIdentity,
  registerGoldenChangeRoutes,
} from '../../../src/policy/golden-change/index.js';
import { InMemoryGoldenChangeStore } from '../../../src/policy/golden-change/store.js';
import { FakeAuditSink } from '../../../src/safety/fake-audit-sink.js';

// OIC-T12: trasy przepływu zmiany złotej reguły. Kontrola ról, uwierzytelnienia agenta i decyzji człowieka.

const NOW = new Date('2026-12-01T10:00:00.000Z');
const clock = { now: () => NOW, nowMs: () => NOW.getTime() };
const plainRule: GoldenRule = GoldenRuleSchema.parse({
  ...GOLDEN_RULES_CATALOG.rules.find((r) => !r.regulated)!,
  status: 'approved', approvedBy: 'human:seed', approvedAt: '2026-01-01', reviewDueAt: '2027-01-01', version: 1, history: [],
});
const regulatedRule: GoldenRule = GoldenRuleSchema.parse({
  ...GOLDEN_RULES_CATALOG.rules.find((r) => r.regulated)!,
  status: 'approved', approvedBy: 'human:seed', approvedAt: '2026-01-01', reviewDueAt: '2027-01-01', version: 1, history: [],
});

// Tożsamość wybierana nagłówkiem x-test-who, żeby autor propozycji i decydent mogli być różni (zakaz self_approval).
function build(
  who: GoldenChangeIdentity | undefined,
  opts: { agent?: { id: string } | undefined; extra?: Record<string, GoldenChangeIdentity> } = {},
) {
  const service = new GoldenChangeService({
    store: new InMemoryGoldenChangeStore(),
    audit: new FakeAuditSink(),
    clock,
    baseCatalog: [plainRule, regulatedRule],
  });
  const app = Fastify();
  registerGoldenChangeRoutes(app, {
    service,
    authenticate: async (req) => {
      const tag = req.headers['x-test-who'];
      if (typeof tag === 'string' && opts.extra?.[tag]) return opts.extra[tag];
      return who;
    },
    authenticateAgent: async () => opts.agent,
  });
  return { app, service };
}

// Nagłówek autora propozycji, gdy decydent ma inną tożsamość.
const as = (tag: string) => ({ 'x-test-who': tag });

const body = (over: Record<string, unknown> = {}) => ({
  ruleId: plainRule.id,
  baseVersion: 1,
  patch: { maxAutonomy: 2 },
  reason: 'Zaostrzenie pulapu po incydencie',
  ...over,
});
const approver: GoldenChangeIdentity = { id: 'u2', role: 'approver' };
const admin: GoldenChangeIdentity = { id: 'u4', role: 'admin' };
const viewer: GoldenChangeIdentity = { id: 'u5', role: 'viewer' };
const compliance: GoldenChangeIdentity = { id: 'u3', role: 'compliance' };

async function propose(app: FastifyInstance, headers: Record<string, string> = {}, over: Record<string, unknown> = {}): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/v1/golden-changes', payload: body(over), headers });
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
}

describe('POST /api/v1/golden-changes (propozycja)', () => {
  it('401 bez tożsamości (ani agent, ani człowiek)', async () => {
    const { app } = build(undefined);
    const res = await app.inject({ method: 'POST', url: '/api/v1/golden-changes', payload: body() });
    expect(res.statusCode).toBe(401);
  });

  it('agent składa propozycję (autor agent:*)', async () => {
    const { app } = build(undefined, { agent: { id: 'a1' } });
    const res = await app.inject({ method: 'POST', url: '/api/v1/golden-changes', payload: body() });
    expect(res.statusCode).toBe(201);
    expect(res.json().proposed_by).toBe('agent:a1');
  });

  it('człowiek składa propozycję (autor human:*)', async () => {
    const { app } = build(approver);
    const res = await app.inject({ method: 'POST', url: '/api/v1/golden-changes', payload: body() });
    expect(res.statusCode).toBe(201);
    expect(res.json().proposed_by).toBe('human:u2');
  });

  it('403 dla roli viewer', async () => {
    const { app } = build(viewer);
    const res = await app.inject({ method: 'POST', url: '/api/v1/golden-changes', payload: body() });
    expect(res.statusCode).toBe(403);
  });

  it('400 przy niepoprawnym wejściu', async () => {
    const { app } = build(approver);
    const res = await app.inject({ method: 'POST', url: '/api/v1/golden-changes', payload: body({ patch: {} }) });
    expect(res.statusCode).toBe(400);
  });

  it('idempotencja przez Idempotency-Key: 200 i ten sam zasób', async () => {
    const { app } = build(approver);
    const headers = { 'idempotency-key': 'key-00000001' };
    const r1 = await app.inject({ method: 'POST', url: '/api/v1/golden-changes', payload: body(), headers });
    const r2 = await app.inject({ method: 'POST', url: '/api/v1/golden-changes', payload: body(), headers });
    expect(r1.statusCode).toBe(201);
    expect(r2.statusCode).toBe(200);
    expect(r2.json().id).toBe(r1.json().id);
  });
});

describe('GET /api/v1/golden-changes (odczyt)', () => {
  it('401 bez tożsamości, 403 dla viewer', async () => {
    const { app: a1 } = build(undefined);
    expect((await a1.inject({ method: 'GET', url: '/api/v1/golden-changes' })).statusCode).toBe(401);
    const { app: a2 } = build(viewer);
    expect((await a2.inject({ method: 'GET', url: '/api/v1/golden-changes' })).statusCode).toBe(403);
  });

  it('400 dla niepoprawnego filtra statusu', async () => {
    const { app } = build(admin);
    const res = await app.inject({ method: 'GET', url: '/api/v1/golden-changes?status=zly' });
    expect(res.statusCode).toBe(400);
  });

  it('zwraca listę dla admina i filtruje po statusie', async () => {
    const { app } = build(admin);
    const id = await propose(app);
    const all = await app.inject({ method: 'GET', url: '/api/v1/golden-changes' });
    expect(all.statusCode).toBe(200);
    expect(all.json().items).toHaveLength(1);
    const pending = await app.inject({ method: 'GET', url: '/api/v1/golden-changes?status=pending' });
    expect(pending.json().items).toHaveLength(1);
    const approved = await app.inject({ method: 'GET', url: '/api/v1/golden-changes?status=approved' });
    expect(approved.json().items).toHaveLength(0);
    expect(id).toBeTruthy();
  });

  it('GET :id zwraca zasób albo 404', async () => {
    const { app } = build(admin);
    const id = await propose(app);
    expect((await app.inject({ method: 'GET', url: `/api/v1/golden-changes/${id}` })).statusCode).toBe(200);
    const missing = '11111111-1111-4111-8111-111111111111';
    expect((await app.inject({ method: 'GET', url: `/api/v1/golden-changes/${missing}` })).statusCode).toBe(404);
  });
});

describe('POST /api/v1/golden-changes/:id/decision (decyzja)', () => {
  it('401 bez tożsamości; 403 dla viewer; 400 przy braku review_due_at przy approve', async () => {
    const { app: a1 } = build(undefined);
    expect((await a1.inject({ method: 'POST', url: '/api/v1/golden-changes/x/decision', payload: { decision: 'reject' } })).statusCode).toBe(401);
    // Viewer nie decyduje: rola sprawdzana w regułach decyzji, więc potrzebna istniejąca propozycja.
    const { app: a2 } = build(viewer, { extra: { author: { id: 'u1', role: 'approver' } } });
    const vId = await propose(a2, as('author'));
    const byViewer = await a2.inject({ method: 'POST', url: `/api/v1/golden-changes/${vId}/decision`, payload: { decision: 'reject' } });
    expect(byViewer.statusCode).toBe(403);
    expect(byViewer.json().reason).toBe('role');
    const { app: a3 } = build(approver, { extra: { author: { id: 'u1', role: 'approver' } } });
    const id = await propose(a3, as('author'));
    const res = await a3.inject({ method: 'POST', url: `/api/v1/golden-changes/${id}/decision`, payload: { decision: 'approve' } });
    expect(res.statusCode).toBe(400);
  });

  it('zatwierdzenie przez approver tworzy nową wersję', async () => {
    const { app } = build(approver, { extra: { author: { id: 'u1', role: 'approver' } } });
    const id = await propose(app, as('author'));
    const res = await app.inject({ method: 'POST', url: `/api/v1/golden-changes/${id}/decision`, payload: { decision: 'approve', review_due_at: '2027-06-01' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'approved', new_version: 2, decided_by: 'human:u2' });
  });

  it('autor nie zatwierdza własnej propozycji (403 self_approval)', async () => {
    const { app } = build(approver);
    const id = await propose(app);
    const res = await app.inject({ method: 'POST', url: `/api/v1/golden-changes/${id}/decision`, payload: { decision: 'approve', review_due_at: '2027-06-01' } });
    expect(res.statusCode).toBe(403);
    expect(res.json().reason).toBe('self_approval');
  });

  it('agent nie ma ścieżki decyzji (401 mimo tokenu agenta)', async () => {
    const { app } = build(undefined, { agent: { id: 'a1' } });
    // Bez tożsamości człowieka decyzyjny endpoint wogóle nie akceptuje tokenu agenta.
    const res = await app.inject({ method: 'POST', url: '/api/v1/golden-changes/11111111-1111-4111-8111-111111111111/decision', payload: { decision: 'reject' } });
    expect(res.statusCode).toBe(401);
  });

  it('reguła regulowana wymaga compliance (403 dla approver)', async () => {
    const { app } = build(approver, { extra: { author: { id: 'u1', role: 'approver' } } });
    const id = await propose(app, as('author'), { ruleId: regulatedRule.id });
    const denied = await app.inject({ method: 'POST', url: `/api/v1/golden-changes/${id}/decision`, payload: { decision: 'approve', review_due_at: '2027-06-01' } });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().reason).toBe('compliance_required');
    const { app: a2 } = build(compliance, { extra: { author: { id: 'u1', role: 'approver' } } });
    const id2 = await propose(a2, as('author'), { ruleId: regulatedRule.id });
    const ok = await a2.inject({ method: 'POST', url: `/api/v1/golden-changes/${id2}/decision`, payload: { decision: 'approve', review_due_at: '2027-06-01' } });
    expect(ok.statusCode).toBe(200);
  });
});
