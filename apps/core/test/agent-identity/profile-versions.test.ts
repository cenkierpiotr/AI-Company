import { createError } from '@acos/contracts';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { PgProfileVersionStore, registerProfileVersionRoutes, type ProfileVersionStore, type ProfileVersionView } from '../../src/agent-identity/index.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import type { AdminIdentity } from '../../src/safety/routes.js';

const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const WHO = 'bbbbbbbb-bbbb-4bbb-8bbb-0000000000ad';
const body = {
  job_title: 'Specjalista ds. ofert',
  style: { role_code: 'sales_pl', tone: 'warm', traits: ['rzeczowy', 'uprzejmy'], phrases: ['dziekuje za wiadomosc'], formality: 0.6, avg_sentence_words: 14 },
};
const view: ProfileVersionView = {
  id: 'v1', version: 1, isActive: true, jobTitle: 'X', createdBy: WHO, createdAt: '2026-12-01T00:00:00.000Z',
  style: { roleCode: 'sales_pl', tone: 'warm', traits: ['a', 'b'], phrases: ['c'], formality: 0.6, avgSentenceWords: 14 },
};

function build(role: AdminIdentity['role'] | null, over: Partial<ProfileVersionStore> = {}) {
  const audit = new FakeAuditSink();
  const calls: unknown[] = [];
  const store: ProfileVersionStore = {
    add: async (id, input) => { calls.push({ id, input }); return { id: 'v2', version: 2 }; },
    list: async (id) => (id === ID ? [view] : undefined),
    ...over,
  };
  const app = Fastify();
  registerProfileVersionRoutes(app, { store, audit, authenticate: async () => (role ? { id: WHO, role } : undefined) });
  return { app, audit, calls };
}
const post = (app: ReturnType<typeof build>['app'], payload: unknown, id = ID) =>
  app.inject({ method: 'POST', url: `/api/v1/agents/${id}/profile-versions`, payload: payload as object });

describe('trasy wersji profilu agenta', () => {
  it('POST: tworzy wersje, mapuje styl, audytuje bez tresci stylu', async () => {
    const { app, audit, calls } = build('admin');
    const r = await post(app, body);
    expect(r.statusCode).toBe(201);
    expect(r.json()).toEqual({ id: 'v2', version: 2 });
    expect(calls[0]).toMatchObject({ id: ID, input: { jobTitle: body.job_title, createdBy: WHO, style: { roleCode: 'sales_pl', avgSentenceWords: 14 } } });
    expect(audit.entries).toHaveLength(1);
    expect(audit.entries[0]!.action).toBe('agent.profile_version_added');
    expect(JSON.stringify(audit.entries[0])).not.toContain('rzeczowy');
  });
  it('approver moze zapisywac, viewer i compliance nie, brak sesji = 401', async () => {
    expect((await post(build('approver').app, body)).statusCode).toBe(201);
    expect((await post(build('viewer').app, body)).statusCode).toBe(403);
    expect((await post(build('compliance').app, body)).statusCode).toBe(403);
    expect((await post(build(null).app, body)).statusCode).toBe(401);
  });
  it('POST: walidacja body i id (400), brak wpisu audytu', async () => {
    const { app, audit } = build('admin');
    expect((await post(app, { ...body, extra: 1 })).statusCode).toBe(400);
    expect((await post(app, { ...body, style: { ...body.style, tone: 'x' } })).statusCode).toBe(400);
    expect((await post(app, { ...body, style: { ...body.style, traits: ['a'] } })).statusCode).toBe(400);
    expect((await post(app, body, 'nie-uuid')).statusCode).toBe(400);
    expect(audit.entries).toHaveLength(0);
  });
  it('POST: zbyt podobny styl z repo daje 400 i brak audytu', async () => {
    const { app, audit } = build('admin', {
      add: async () => {
        throw createError({ code: 'VALIDATION_FAILED', message: 'Styl zbyt podobny.', correlation_id: 'c', field_errors: [{ field: 'style', message: 'Styl zbyt podobny.' }] });
      },
    });
    const r = await post(app, body);
    expect(r.statusCode).toBe(400);
    expect(audit.entries).toHaveLength(0);
  });
  it('GET: lista w camelCase->snake_case; 404 dla nieznanej tozsamosci; 403 dla viewera', async () => {
    const { app } = build('approver');
    const r = await app.inject({ method: 'GET', url: `/api/v1/agents/${ID}/profile-versions` });
    expect(r.statusCode).toBe(200);
    expect(r.json().versions[0]).toMatchObject({ version: 1, is_active: true, style: { role_code: 'sales_pl', avg_sentence_words: 14 } });
    const nf = await app.inject({ method: 'GET', url: '/api/v1/agents/aaaaaaaa-aaaa-4aaa-8aaa-000000000002/profile-versions' });
    expect(nf.statusCode).toBe(404);
    const v = await build('viewer').app.inject({ method: 'GET', url: `/api/v1/agents/${ID}/profile-versions` });
    expect(v.statusCode).toBe(403);
  });
});

describe('PgProfileVersionStore', () => {
  it('list: undefined gdy brak tozsamosci, mapuje wiersze gdy jest', async () => {
    const rows: Record<string, unknown>[] = [
      { id: 'v1', version: 1, is_active: true, job_title: 'J', created_by: null, created_at: new Date('2026-12-01T00:00:00Z'), role_code: 'r_x', tone: 'warm', traits: ['a', 'b'], phrases: ['c'], formality: '0.60', avg_sentence_words: 10 },
    ];
    let exists = false;
    const pool = {
      query: async (t: string) => ({ rows: t.includes('FROM agent_identities') ? (exists ? [{}] : []) : rows }),
      connect: async () => { throw new Error('nieuzywane'); },
    };
    const s = new PgProfileVersionStore({ addProfileVersion: async () => ({ id: 'n', version: 1 }) }, pool);
    expect(await s.list(ID)).toBeUndefined();
    exists = true;
    const l = await s.list(ID);
    expect(l?.[0]).toMatchObject({ version: 1, createdBy: null, createdAt: '2026-12-01T00:00:00.000Z', style: { formality: 0.6 } });
    expect(await s.add(ID, { jobTitle: 'J', style: l![0]!.style, createdBy: WHO }, 'c')).toEqual({ id: 'n', version: 1 });
  });
});
