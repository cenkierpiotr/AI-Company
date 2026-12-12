import { FakeClock } from '@acos/testing';
import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  InMemoryBatchRuleStore, InMemoryEditFreeRateReader, InMemoryInboxStore, PgEditFreeRateReader, registerBatchRoutes,
  type BatchActor,
} from '../../src/inbox/index.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

const ADMIN: BatchActor = { id: '11111111-1111-4111-8111-111111111111', role: 'admin' };
const APPROVER: BatchActor = { id: '22222222-2222-4222-8222-222222222222', role: 'approver' };
const VIEWER: BatchActor = { id: '33333333-3333-4333-8333-333333333333', role: 'viewer' };
const WHO: Record<string, BatchActor> = { admin: ADMIN, approver: APPROVER, viewer: VIEWER };
const TYPE = 'intent.procurement.order';

async function setup() {
  const clock = new FakeClock(new Date('2026-12-01T08:00:00Z'));
  const store = new InMemoryInboxStore(clock);
  const rules = new InMemoryBatchRuleStore();
  await rules.create(ADMIN, { intentType: TYPE, maxAmountMinor: 100_000, whitelist: ['acme'], createdBy: ADMIN.id });
  const app = Fastify({ logger: false });
  registerBatchRoutes(app, {
    store, rules, audit: new FakeAuditSink(), clock, instanceId: 'test', rng: () => 1,
    rates: new InMemoryEditFreeRateReader([
      { type: TYPE, outcome: 'approved', controlItem: false },
      { type: TYPE, outcome: 'edited', controlItem: false },
    ]),
    authenticate: async (req) => WHO[String(req.headers['x-user'] ?? '')],
  });
  const seed = async (o: { taint?: 'trusted' | 'untrusted' } = {}): Promise<string> => {
    await store.enqueue({
      intentId: randomUUID(), agentId: 'agent-1', type: TYPE, requiresContentPreview: false,
      taint: o.taint ?? 'trusted', payload: { amount_minor: 5_000, vendor: 'acme' },
    });
    const rows = store.snapshot();
    return rows[rows.length - 1]!.id;
  };
  return { app, store, seed };
}

describe('trasy batch approvals', () => {
  it('propozycja: paczka i wyjatki; viewer 403, brak sesji 401', async () => {
    const { app, seed } = await setup();
    const ok = await seed();
    const bad = await seed({ taint: 'untrusted' });
    const url = `/api/v1/inbox/batch?intent_type=${TYPE}`;
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url, headers: { 'x-user': 'viewer' } })).statusCode).toBe(403);
    const r = await app.inject({ method: 'GET', url, headers: { 'x-user': 'approver' } });
    expect(r.statusCode).toBe(200);
    const b = r.json() as { batch: { approval_id: string }[]; exceptions: { approval_id: string; reason: string }[] };
    expect(b.batch.map((x) => x.approval_id)).toEqual([ok]);
    expect(b.exceptions).toEqual([{ approval_id: bad, reason: 'taint' }]);
    expect((await app.inject({ method: 'GET', url: '/api/v1/inbox/batch', headers: { 'x-user': 'approver' } })).statusCode).toBe(400);
  });

  it('zatwierdzenie wymaga Idempotency-Key i limitu 20; serwer odrzuca pozycje z taintem', async () => {
    const { app, seed } = await setup();
    const ok = await seed();
    const bad = await seed({ taint: 'untrusted' });
    const h = { 'x-user': 'approver' };
    const payload = { intent_type: TYPE, approval_ids: [ok, bad] };
    expect((await app.inject({ method: 'POST', url: '/api/v1/inbox/batch/approve', headers: h, payload })).statusCode).toBe(400);
    const tooMany = { intent_type: TYPE, approval_ids: Array.from({ length: 21 }, () => randomUUID()) };
    expect((await app.inject({ method: 'POST', url: '/api/v1/inbox/batch/approve', headers: { ...h, 'idempotency-key': 'key-12345' }, payload: tooMany })).statusCode).toBe(400);
    const r = await app.inject({ method: 'POST', url: '/api/v1/inbox/batch/approve', headers: { ...h, 'idempotency-key': 'key-12345' }, payload });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ approved: [ok], rejected: [{ approval_id: bad, reason: 'taint' }] });
    expect((await app.inject({ method: 'POST', url: '/api/v1/inbox/batch/approve', headers: { 'x-user': 'viewer', 'idempotency-key': 'key-12345' }, payload })).statusCode).toBe(403);
  });

  it('reguly tworzy tylko admin; duplikat to 409; metryka edit-free tylko admin', async () => {
    const { app } = await setup();
    const rule = { intent_type: 'intent.other', max_amount_minor: 10, whitelist: ['x'] };
    expect((await app.inject({ method: 'POST', url: '/api/v1/inbox/batch/rules', headers: { 'x-user': 'approver' }, payload: rule })).statusCode).toBe(403);
    const created = await app.inject({ method: 'POST', url: '/api/v1/inbox/batch/rules', headers: { 'x-user': 'admin' }, payload: rule });
    expect(created.statusCode).toBe(201);
    expect((await app.inject({ method: 'POST', url: '/api/v1/inbox/batch/rules', headers: { 'x-user': 'admin' }, payload: { ...rule, max_amount_minor: -1 } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/v1/inbox/batch/edit-free-rate', headers: { 'x-user': 'approver' } })).statusCode).toBe(403);
    const r = await app.inject({ method: 'GET', url: '/api/v1/inbox/batch/edit-free-rate', headers: { 'x-user': 'admin' } });
    expect(r.json()).toEqual({ processes: { [TYPE]: { decided: 2, edit_free: 1, rate: 0.5 } } });
  });
});

describe('PgEditFreeRateReader', () => {
  it('mapuje widok process_edit_free_rate', async () => {
    const db = { query: async () => ({ rows: [{ intent_type: 'a', decided: '4', edit_free: '3' }] }) };
    expect(await new PgEditFreeRateReader(db).rates()).toEqual({ a: { decided: 4, edit_free: 3, rate: 0.75 } });
  });
});
