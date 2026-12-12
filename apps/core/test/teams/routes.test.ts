import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryTeamRepo, registerTeamRoutes } from '../../src/teams/index.js';

const H = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
const AG = 'bbbbbbbb-bbbb-4bbb-8bbb-0000000000a1';
const ADMIN = 'bbbbbbbb-bbbb-4bbb-8bbb-0000000000ad';

function build(role: 'viewer' | 'approver' | 'compliance' | 'admin' | undefined) {
  const audit = new FakeAuditSink();
  const repo = new InMemoryTeamRepo(new Map([[H, 'human'], [AG, 'agent']]));
  const app = Fastify();
  registerTeamRoutes(app, {
    repo,
    audit,
    authenticate: async () => (role ? { id: ADMIN, role } : undefined),
    permissions: {
      of: async (id) =>
        id === AG ? { permissions: ['read', 'write', 'deploy'], manifestPermissions: ['read', 'write'] } : { permissions: ['read', 'write', 'approve'] },
    },
  });
  return { app, audit };
}

describe('trasy zespolow', () => {
  it('401 bez sesji, 403 zapis dla approvera, odczyt dozwolony', async () => {
    expect((await build(undefined).app.inject({ method: 'GET', url: '/api/v1/teams' })).statusCode).toBe(401);
    const b = build('approver');
    expect((await b.app.inject({ method: 'GET', url: '/api/v1/teams' })).statusCode).toBe(200);
    expect((await b.app.inject({ method: 'POST', url: '/api/v1/teams', payload: { name: 'X' } })).statusCode).toBe(403);
    expect((await build('viewer').app.inject({ method: 'GET', url: '/api/v1/teams' })).statusCode).toBe(403);
  });
  it('tworzy zespol, dodaje czlonkow, liczy przeciecie uprawnien i audytuje', async () => {
    const { app, audit } = build('admin');
    const c = await app.inject({ method: 'POST', url: '/api/v1/teams', payload: { name: 'Zespol A', project_ref: 'proj-1' } });
    expect(c.statusCode).toBe(201);
    const id = c.json().id as string;
    expect((await app.inject({ method: 'POST', url: `/api/v1/teams/${id}/members`, payload: { person_id: H, role: 'lead' } })).statusCode).toBe(201);
    const r = await app.inject({ method: 'POST', url: `/api/v1/teams/${id}/members`, payload: { person_id: AG } });
    expect(r.json().effective_permissions).toEqual(['read', 'write']);
    expect((await app.inject({ method: 'GET', url: `/api/v1/teams/${id}` })).json().members).toHaveLength(2);
    const d = await app.inject({ method: 'DELETE', url: `/api/v1/teams/${id}/members/${AG}` });
    expect(d.json().members).toHaveLength(1);
    expect(audit.entries.map((e) => e.action)).toEqual(['team.created', 'team.member_set', 'team.member_set', 'team.member_removed']);
  });
  it('bledy: walidacja 400, nieznany zespol/osoba/czlonek 404', async () => {
    const { app } = build('admin');
    expect((await app.inject({ method: 'POST', url: '/api/v1/teams', payload: { name: '' } })).statusCode).toBe(400);
    const id = (await app.inject({ method: 'POST', url: '/api/v1/teams', payload: { name: 'Z' } })).json().id as string;
    const unknown = 'bbbbbbbb-bbbb-4bbb-8bbb-0000000000ff';
    expect((await app.inject({ method: 'POST', url: `/api/v1/teams/${id}/members`, payload: { person_id: unknown } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `/api/v1/teams/${unknown}/members`, payload: { person_id: H } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/teams/${id}/members/${H}` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/v1/teams/${unknown}` })).statusCode).toBe(404);
  });
});

describe('effective_permissions bez null', () => {
  it('pusty zespol daje [] a nie null', async () => {
    const { app } = build('admin');
    const c = await app.inject({ method: 'POST', url: '/api/v1/teams', payload: { name: 'Pusty' } });
    expect(c.json().effective_permissions).toEqual([]);
  });
});
