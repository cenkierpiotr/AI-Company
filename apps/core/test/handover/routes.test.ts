import { FakeClock } from '@acos/testing';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  HandoverService, InMemoryCaseHistory, InMemoryHandoverRepo, InMemoryPeopleDirectory, registerHandoverRoutes,
  type Actor,
} from '../../src/handover/index.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '44444444-4444-4444-8444-444444444444';
const CASE = 'case:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USERS: Record<string, Actor> = { a: { personId: A, role: 'user' }, b: { personId: B, role: 'user' }, c: { personId: C, role: 'user' } };

async function setup() {
  const repo = new InMemoryHandoverRepo();
  await repo.setOwner(CASE, A, new Date());
  const service = new HandoverService({
    repo,
    people: new InMemoryPeopleDirectory([A, B, C].map((id) => ({ id, kind: 'human' as const, isActive: true }))),
    history: new InMemoryCaseHistory(),
    audit: new FakeAuditSink(),
    clock: new FakeClock(new Date('2026-12-01T08:00:00Z')),
    notifier: { notify: async () => ({ action: 'deliver_now' }) },
  });
  const app = Fastify({ logger: false });
  registerHandoverRoutes(app, { service, authenticate: async (req) => USERS[String(req.headers['x-user'] ?? '')] });
  return app;
}
const body = { case_ref: CASE, to_person: B, reason_code: 'leave', context: {} };

describe('trasy handover', () => {
  it('brak sesji 401, zla walidacja 400', async () => {
    const app = await setup();
    expect((await app.inject({ method: 'POST', url: '/api/v1/handovers', payload: body })).statusCode).toBe(401);
    const r = await app.inject({ method: 'POST', url: '/api/v1/handovers', headers: { 'x-user': 'a' }, payload: { ...body, reason_code: 'xx' } });
    expect(r.statusCode).toBe(400);
  });

  it('pelny przeplyw: zlecenie, postronny 403, akceptacja, historia dla nowego wlasciciela', async () => {
    const app = await setup();
    const created = await app.inject({ method: 'POST', url: '/api/v1/handovers', headers: { 'x-user': 'a' }, payload: body });
    expect(created.statusCode).toBe(201);
    const id = (created.json() as { id: string }).id;
    expect((await app.inject({ method: 'POST', url: '/api/v1/handovers', headers: { 'x-user': 'c' }, payload: body })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/api/v1/handovers/${id}/accept`, headers: { 'x-user': 'c' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/api/v1/cases/${CASE}/history`, headers: { 'x-user': 'b' } })).statusCode).toBe(403);
    const ok = await app.inject({ method: 'POST', url: `/api/v1/handovers/${id}/accept`, headers: { 'x-user': 'b' } });
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as { status: string }).status).toBe('accepted');
    expect((await app.inject({ method: 'GET', url: `/api/v1/cases/${CASE}/history`, headers: { 'x-user': 'b' } })).statusCode).toBe(200);
  });

  it('anulowanie przez zlecajacego, niepoprawny uuid 400', async () => {
    const app = await setup();
    const id = ((await app.inject({ method: 'POST', url: '/api/v1/handovers', headers: { 'x-user': 'a' }, payload: body })).json() as { id: string }).id;
    const r = await app.inject({ method: 'POST', url: `/api/v1/handovers/${id}/cancel`, headers: { 'x-user': 'a' } });
    expect(r.statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/handovers/zly/cancel', headers: { 'x-user': 'a' } })).statusCode).toBe(400);
  });
});
