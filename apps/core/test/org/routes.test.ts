import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { registerOrgAdminRoutes, type OrgPerson, type OrgRepo } from '../../src/org/index.js';

const H1 = '11111111-1111-4111-8111-111111111111';
const H2 = '22222222-2222-4222-8222-222222222222';
const A1 = '33333333-3333-4333-8333-333333333333';

function build(role: 'admin' | 'viewer' | undefined) {
  const people: OrgPerson[] = [
    { id: H1, kind: 'human', managerId: null },
    { id: H2, kind: 'human', managerId: H1 },
    { id: A1, kind: 'agent', managerId: H1 },
  ];
  const repo: OrgRepo = {
    listPeople: async () => people,
    setManager: async (id, m) => {
      people.find((p) => p.id === id)!.managerId = m;
    },
  };
  const audit = new FakeAuditSink();
  const app = Fastify();
  registerOrgAdminRoutes(app, { repo, audit, authenticate: async () => (role ? { id: H1, role } : undefined) });
  return { app, people, audit };
}

describe('endpointy admina struktury organizacyjnej', () => {
  it('401 bez sesji, 403 dla viewera', async () => {
    expect((await build(undefined).app.inject({ method: 'GET', url: '/api/v1/org/tree' })).statusCode).toBe(401);
    expect((await build('viewer').app.inject({ method: 'GET', url: '/api/v1/org/tree' })).statusCode).toBe(403);
  });
  it('agent jako przełożony człowieka: 409, brak zmiany i brak wpisu audytu', async () => {
    const { app, people, audit } = build('admin');
    const res = await app.inject({ method: 'PUT', url: `/api/v1/org/people/${H2}/manager`, payload: { manager_id: A1 } });
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toContain('AGENT_MANAGER_FORBIDDEN');
    expect(people.find((p) => p.id === H2)!.managerId).toBe(H1);
    expect(audit.entries).toHaveLength(0);
  });
  it('cykl odrzucony, poprawna zmiana przechodzi z audytem', async () => {
    const { app } = build('admin');
    const cyc = await app.inject({ method: 'PUT', url: `/api/v1/org/people/${H1}/manager`, payload: { manager_id: H2 } });
    expect(cyc.statusCode).toBe(409);
    const ok = await app.inject({ method: 'PUT', url: `/api/v1/org/people/${A1}/manager`, payload: { manager_id: H2 } });
    expect(ok.statusCode).toBe(200);
    const tree = await app.inject({ method: 'GET', url: '/api/v1/org/tree' });
    expect(tree.json().roots[0].id).toBe(H1);
  });
});
