import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { InMemoryInternalCommStore } from '../../src/internal-comm/store.js';
import { InMemoryMailboxStore, MailboxService, addMailboxToThread, registerMailboxRoutes, type PersonRef } from '../../src/mailboxes/index.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

const POS = 'cccccccc-cccc-4ccc-8ccc-000000000001';
const H1 = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
const H2 = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000002';
const AG = 'bbbbbbbb-bbbb-4bbb-8bbb-0000000000a1';
const ADMIN = 'bbbbbbbb-bbbb-4bbb-8bbb-0000000000ad';
const people = new Map<string, PersonRef>([
  [H1, { id: H1, kind: 'human', positionId: POS }],
  [H2, { id: H2, kind: 'human', positionId: null }],
  [AG, { id: AG, kind: 'agent', positionId: POS }],
]);
const perms: Record<string, { permissions: string[]; manifestPermissions?: string[] }> = {
  [H1]: { permissions: ['mailbox:write'] },
  [AG]: { permissions: ['mailbox:manage', 'mailbox:write'], manifestPermissions: ['mailbox:write'] },
};

function build() {
  const audit = new FakeAuditSink();
  const store = new InMemoryMailboxStore(people);
  const service = new MailboxService({ store, audit, permissions: { of: async (id) => perms[id] ?? { permissions: [] } } });
  return { audit, store, service };
}

describe('serwis skrzynek', () => {
  it('przypisuje czlonka do skrzynki grupowej i audytuje', async () => {
    const { service, audit } = build();
    const mb = await service.create({ code: 'sprzedaz', name: 'Sprzedaz', kind: 'group' }, { id: ADMIN }, 'c1');
    if (!mb.ok) throw new Error('create');
    const r = await service.assign(mb.value.id, H2, 'write', { id: ADMIN, bypassManage: true }, 'c2');
    expect(r).toEqual({ ok: true, value: { created: true } });
    expect(await service.canAccess(mb.value.id, H2, 'write')).toBe(true);
    expect(await service.canAccess(mb.value.id, H2, 'manage')).toBe(false);
    expect(audit.entries.map((e) => e.action)).toEqual(['mailbox.created', 'mailbox.member_set']);
  });

  it('funkcyjna dziedziczy uprawnienia z roli, agent ograniczony manifestem i bez manage', async () => {
    const { service } = build();
    const mb = await service.create({ code: 'faktury', name: 'Faktury', kind: 'functional', positionId: POS }, { id: ADMIN }, 'c');
    if (!mb.ok) throw new Error('create');
    expect(await service.canAccess(mb.value.id, H1, 'write')).toBe(true);
    expect(await service.canAccess(mb.value.id, H1, 'manage')).toBe(false);
    expect(await service.canAccess(mb.value.id, AG, 'write')).toBe(true);
    expect(await service.canAccess(mb.value.id, AG, 'manage')).toBe(false);
    expect(await service.canAccess(mb.value.id, H2, 'read')).toBe(false);
    expect((await service.recipients(mb.value.id)).map((r) => r.id).sort()).toEqual([H1, AG].sort());
  });

  it('archiwizacja blokuje nowe przypisania i zeruje odbiorcow', async () => {
    const { service } = build();
    const mb = await service.create({ code: 'zespol', name: 'Zespol', kind: 'group' }, { id: ADMIN }, 'c');
    if (!mb.ok) throw new Error('create');
    await service.assign(mb.value.id, H1, 'read', { id: ADMIN, bypassManage: true }, 'c');
    expect((await service.archive(mb.value.id, { id: ADMIN }, 'c')).ok).toBe(true);
    const r = await service.assign(mb.value.id, H2, 'read', { id: ADMIN, bypassManage: true }, 'c');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('CONFLICT');
    expect(await service.recipients(mb.value.id)).toEqual([]);
    expect(await service.canAccess(mb.value.id, H1, 'write')).toBe(false);
  });

  it('agent nie dostaje manage, duplikat kodu i walidacja rodzaju', async () => {
    const { service } = build();
    const g = await service.create({ code: 'abc', name: 'A', kind: 'group' }, { id: ADMIN }, 'c');
    if (!g.ok) throw new Error('create');
    const r = await service.assign(g.value.id, AG, 'manage', { id: ADMIN, bypassManage: true }, 'c');
    expect(r.ok).toBe(false);
    expect((await service.create({ code: 'abc', name: 'B', kind: 'group' }, { id: ADMIN }, 'c')).ok).toBe(false);
    expect((await service.create({ code: 'fff', name: 'F', kind: 'functional' }, { id: ADMIN }, 'c')).ok).toBe(false);
    expect((await service.create({ code: 'ggg', name: 'G', kind: 'group', positionId: POS }, { id: ADMIN }, 'c')).ok).toBe(false);
    expect((await service.create({ code: 'A B', name: 'G', kind: 'group' }, { id: ADMIN }, 'c')).ok).toBe(false);
  });

  it('zwykly czlonek bez manage nie przypisuje innych', async () => {
    const { service } = build();
    const g = await service.create({ code: 'abc', name: 'A', kind: 'group' }, { id: ADMIN }, 'c');
    if (!g.ok) throw new Error('create');
    await service.assign(g.value.id, H1, 'write', { id: ADMIN, bypassManage: true }, 'c');
    const r = await service.assign(g.value.id, H2, 'read', { id: H1 }, 'c');
    expect(r.ok).toBe(false);
    await service.assign(g.value.id, H1, 'manage', { id: ADMIN, bypassManage: true }, 'c');
    expect((await service.assign(g.value.id, H2, 'read', { id: H1 }, 'c')).ok).toBe(true);
    expect((await service.visibleTo(H2)).map((m) => m.id)).toEqual([g.value.id]);
  });

  it('odbiorcy skrzynki trafiaja do watku internal-comm', async () => {
    const { service } = build();
    const g = await service.create({ code: 'abc', name: 'A', kind: 'group' }, { id: ADMIN }, 'c');
    if (!g.ok) throw new Error('create');
    await service.assign(g.value.id, H2, 'read', { id: ADMIN, bypassManage: true }, 'c');
    const comm = new InMemoryInternalCommStore();
    const tid = 'dddddddd-dddd-4ddd-8ddd-000000000001';
    await comm.createThread({ id: tid, subject: 'x', teamId: null, createdBy: ADMIN });
    expect(await addMailboxToThread({ store: comm, mailboxes: service }, tid, g.value.id)).toBe(1);
    expect(await comm.isParticipant(tid, { kind: 'human', id: H2 })).toBe(true);
  });
});

function http(role: 'viewer' | 'approver' | 'admin' | undefined) {
  const b = build();
  const app = Fastify();
  registerMailboxRoutes(app, { service: b.service, store: b.store, authenticate: async () => (role ? { id: ADMIN, role } : undefined) });
  return app;
}

describe('trasy skrzynek', () => {
  it('401, 403 i odczyt dla approvera', async () => {
    expect((await http(undefined).inject({ method: 'GET', url: '/api/v1/mailboxes' })).statusCode).toBe(401);
    const a = http('approver');
    expect((await a.inject({ method: 'GET', url: '/api/v1/mailboxes' })).statusCode).toBe(200);
    expect((await a.inject({ method: 'POST', url: '/api/v1/mailboxes', payload: { code: 'abc', name: 'A', kind: 'group' } })).statusCode).toBe(403);
    expect((await http('viewer').inject({ method: 'GET', url: '/api/v1/mailboxes' })).statusCode).toBe(403);
  });

  it('pelny przeplyw: utworz, przypisz, archiwizuj, 409 na nowe przypisanie', async () => {
    const app = http('admin');
    const c = await app.inject({ method: 'POST', url: '/api/v1/mailboxes', payload: { code: 'support', name: 'Support', kind: 'group' } });
    expect(c.statusCode).toBe(201);
    const id = c.json().id as string;
    expect((await app.inject({ method: 'POST', url: `/api/v1/mailboxes/${id}/members`, payload: { person_id: H1, access: 'write' } })).statusCode).toBe(201);
    expect((await app.inject({ method: 'POST', url: `/api/v1/mailboxes/${id}/members`, payload: { person_id: H1, access: 'read' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/api/v1/mailboxes/${id}/members`, payload: { person_id: AG, access: 'manage' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `/api/v1/mailboxes/${id}/archive` })).json().status).toBe('archived');
    expect((await app.inject({ method: 'POST', url: `/api/v1/mailboxes/${id}/members`, payload: { person_id: H2 } })).statusCode).toBe(409);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/mailboxes/${id}/members/${H1}` })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/mailboxes/nie-uuid' })).statusCode).toBe(404);
  });

  it('walidacja: strict body i brak stanowiska dla funkcyjnej', async () => {
    const app = http('admin');
    expect((await app.inject({ method: 'POST', url: '/api/v1/mailboxes', payload: { code: 'abc', name: 'A', kind: 'group', x: 1 } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/mailboxes', payload: { code: 'abc', name: 'A', kind: 'functional' } })).statusCode).toBe(400);
  });
});
