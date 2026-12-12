import { FakeClock } from '@acos/testing';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { DelegationService, InMemoryDelegationStore, registerDelegationAdminRoutes } from '../../src/org/index.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const B = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002';
const AG = 'aaaaaaaa-aaaa-4aaa-8aaa-0000000000a1';
const ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-0000000000ad';

function build(role: 'admin' | 'viewer' | undefined) {
  const clock = new FakeClock(new Date('2026-12-01T08:00:00Z'));
  const audit = new FakeAuditSink();
  const service = new DelegationService({
    store: new InMemoryDelegationStore(),
    clock,
    audit,
    directory: {
      kindOf: async (id) => (id === AG ? 'agent' : id === A || id === B ? 'human' : null),
      roleOf: async () => 'viewer',
    },
  });
  const app = Fastify();
  registerDelegationAdminRoutes(app, { service, authenticate: async () => (role ? { id: ADMIN, role } : undefined) });
  return { app, audit };
}

const body = (over: Record<string, unknown> = {}) => ({
  from_person_id: A,
  to_person_id: B,
  scope: 'all',
  valid_from: '2026-12-01T08:00:00.000Z',
  valid_to: '2026-12-05T08:00:00.000Z',
  reason_code: 'vacation',
  ...over,
});

describe('trasy admina delegacji', () => {
  it('401 bez sesji i 403 dla viewera', async () => {
    expect((await build(undefined).app.inject({ method: 'GET', url: '/api/v1/org/delegations' })).statusCode).toBe(401);
    expect((await build('viewer').app.inject({ method: 'POST', url: '/api/v1/org/delegations', payload: body() })).statusCode).toBe(403);
  });
  it('tworzy, listuje i odwoluje delegacje z audytem', async () => {
    const { app, audit } = build('admin');
    const c = await app.inject({ method: 'POST', url: '/api/v1/org/delegations', payload: body() });
    expect(c.statusCode).toBe(201);
    const id = c.json().id as string;
    expect((await app.inject({ method: 'GET', url: '/api/v1/org/delegations' })).json().delegations).toHaveLength(1);
    const r = await app.inject({ method: 'DELETE', url: `/api/v1/org/delegations/${id}` });
    expect(r.statusCode).toBe(200);
    expect(r.json().revoked_at).not.toBeNull();
    expect((await app.inject({ method: 'GET', url: '/api/v1/org/delegations' })).json().delegations).toHaveLength(0);
    expect(audit.entries.map((e) => e.action)).toEqual(['delegation.created', 'delegation.revoked']);
  });
  it('odrzuca delegowanie na agenta (400) i niepoprawne body', async () => {
    const { app } = build('admin');
    const a = await app.inject({ method: 'POST', url: '/api/v1/org/delegations', payload: body({ to_person_id: AG }) });
    expect(a.statusCode).toBe(400);
    const bad = await app.inject({ method: 'POST', url: '/api/v1/org/delegations', payload: body({ valid_to: 'jutro' }) });
    expect(bad.statusCode).toBe(400);
  });
  it('odwolanie nieistniejacej delegacji: 404', async () => {
    const res = await build('admin').app.inject({ method: 'DELETE', url: `/api/v1/org/delegations/${A}` });
    expect(res.statusCode).toBe(404);
  });
});
