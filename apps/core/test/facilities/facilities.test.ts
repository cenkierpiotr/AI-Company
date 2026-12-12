import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import type { Actor } from '../../src/w53-common/errors.js';
import { FacilitiesService } from '../../src/facilities/service.js';
import { InMemoryFacilitiesStore } from '../../src/facilities/store.js';
import { registerFacilitiesRoutes } from '../../src/facilities/routes.js';
import { createFacilities, isFacilitiesEnabled } from '../../src/facilities/wire.js';
import { FACILITIES_LEASE_INTENT } from '../../src/facilities/types.js';

const ROOT = resolve(__dirname, '../../../..');
const AUTHOR: Actor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const BOSS: Actor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a2' };
const AGENT: Actor = { kind: 'agent', id: '00000000-0000-4000-8000-000000005310' };

function setup() {
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const store = new InMemoryFacilitiesStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  let n = 0;
  const svc = new FacilitiesService({ clock, store, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, svc };
}
const req = (s: ReturnType<typeof setup>, ref = 'ZG-001') => s.svc.reportRequest({ ref, site: 'Biuro Lumera, pietro 2', category: 'maintenance', description: 'Nie dziala klimatyzacja.' }, AGENT);
const lease = (s: ReturnType<typeof setup>, actor: Actor = AGENT, over: Partial<{ startDate: string; endDate: string }> = {}) =>
  s.svc.draftLease({ property: 'Biuro Lumera, pietro 2', counterparty: 'Nieruchomosci Alfa', direction: 'lease_in', startDate: '2026-01-01', endDate: '2027-01-01', docRef: 'UM-2026-01', ...over }, actor);

describe('Facilities: zgloszenia', () => {
  it('idempotencja po ref; zla kategoria i puste pola: INVALID', async () => {
    const s = setup();
    const a = await req(s);
    expect((await req(s)).request.id).toBe(a.request.id);
    expect(s.store.requests.size).toBe(1);
    await expect(s.svc.reportRequest({ ref: 'x', site: 's', category: 'zla' as never, description: 'd' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.reportRequest({ ref: ' ', site: 's', category: 'it', description: 'd' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.reportRequest({ ref: 'r', site: 's', category: 'it', description: '' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });
  it('agent przyjmuje do realizacji, ale nie zamyka: FORBIDDEN; zamyka czlowiek tylko z in_progress', async () => {
    const s = setup();
    const { request } = await req(s);
    await expect(s.svc.closeRequest(request.id, 'done', BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await s.svc.startRequest(request.id, AGENT)).status).toBe('in_progress');
    await expect(s.svc.startRequest(request.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.closeRequest(request.id, 'done', AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const done = await s.svc.closeRequest(request.id, 'done', BOSS);
    expect(done).toMatchObject({ status: 'done', closedBy: BOSS.id, closedAt: '2026-12-06T10:00:00.000Z' });
    await expect(s.svc.closeRequest(request.id, 'cancelled', BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('anulowanie otwartego przez czlowieka; zly wynik INVALID; nieznane NOT_FOUND', async () => {
    const s = setup();
    const { request } = await req(s);
    await expect(s.svc.closeRequest(request.id, 'zly' as never, BOSS)).rejects.toMatchObject({ code: 'INVALID' });
    expect((await s.svc.closeRequest(request.id, 'cancelled', BOSS)).status).toBe('cancelled');
    await expect(s.svc.startRequest('nie-ma', AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await s.svc.listRequests('open')).toHaveLength(0);
  });
});

describe('Facilities: najem (szkice)', () => {
  it('agent tworzy tylko szkic; duplikat nie tworzy drugiego; bledne daty INVALID', async () => {
    const s = setup();
    const a = await lease(s);
    expect(a.lease.status).toBe('draft');
    expect((await lease(s)).created).toBe(false);
    await expect(lease(s, AGENT, { endDate: '2026-01-01' })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(lease(s, AGENT, { startDate: '2026-02-30' })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.draftLease({ property: 'p', counterparty: 'c', direction: 'zly' as never, startDate: '2026-01-01', endDate: '2027-01-01', docRef: 'd' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });
  it('zgloszenie = inbox intent.facilities.lease; agent nie zatwierdza ani nie podpisuje; cztery oczy', async () => {
    const s = setup();
    const { lease: l } = await lease(s, AUTHOR);
    await s.svc.submitLease(l.id, AUTHOR);
    expect(s.inbox.items[0]).toMatchObject({ type: FACILITIES_LEASE_INTENT, requiresContentPreview: true });
    await expect(s.svc.submitLease(l.id, AUTHOR)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.decideLease(l.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.decideLease(l.id, true, AUTHOR)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.markLeaseSigned(l.id, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.decideLease(l.id, true, BOSS);
    await expect(s.svc.markLeaseSigned(l.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.markLeaseSigned(l.id, BOSS)).status).toBe('done');
    await expect(s.svc.markLeaseSigned(l.id, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('expiringLeases: tylko podpisane konczace sie w oknie; zle okno INVALID', async () => {
    const s = setup();
    for (const [prop, end] of [['A', '2027-01-01'], ['B', '2027-06-01'], ['C', '2026-12-05']] as const) {
      const { lease: l } = await s.svc.draftLease({ property: prop, counterparty: 'K', direction: 'lease_out', startDate: '2025-01-01', endDate: end, docRef: `D-${prop}` }, AGENT);
      await s.svc.submitLease(l.id, AGENT);
      await s.svc.decideLease(l.id, true, BOSS);
      await s.svc.markLeaseSigned(l.id, BOSS);
    }
    await lease(s, AGENT, { endDate: '2026-12-20' });
    expect((await s.svc.expiringLeases(60)).map((l) => l.property)).toEqual(['A']);
    await expect(s.svc.expiringLeases(-5)).rejects.toMatchObject({ code: 'INVALID' });
  });
});

describe('Facilities: flaga, trasy, definicje', () => {
  it('modul domyslnie wylaczony', () => {
    expect(isFacilitiesEnabled({})).toBe(false);
    const s = setup();
    const w = { db: { query: async () => ({ rows: [] }) }, clock: s.clock, inbox: s.inbox, audit: s.audit };
    expect(createFacilities({ ...w, env: {} })).toBeUndefined();
    expect(createFacilities({ ...w, env: { FACILITIES_ENABLED: '1' } })?.service).toBeInstanceOf(FacilitiesService);
  });
  it('trasy: 401, viewer nie pisze, compliance 403, wylaczony 409, admin dziala', async () => {
    const s = setup();
    let who: { id: string; role: 'admin' | 'approver' | 'viewer' | 'compliance' } | undefined;
    const mk = async (service?: FacilitiesService) => {
      const app = Fastify();
      registerFacilitiesRoutes(app, { service, authenticate: async () => who });
      await app.ready();
      return app;
    };
    const app = await mk(s.svc);
    const body = { ref: 'ZG-9', site: 'Biuro', category: 'it', description: 'Opis' };
    who = undefined;
    expect((await app.inject({ method: 'POST', url: '/api/v1/facilities/requests', payload: body })).statusCode).toBe(401);
    who = { id: BOSS.id, role: 'viewer' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/facilities/requests', payload: body })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/v1/facilities/leases/expiring' })).statusCode).toBe(200);
    who = { id: BOSS.id, role: 'compliance' };
    expect((await app.inject({ method: 'GET', url: '/api/v1/facilities/requests' })).statusCode).toBe(403);
    who = { id: BOSS.id, role: 'admin' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/facilities/requests', payload: body })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/facilities/requests', payload: { ref: 'x' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/facilities/leases/decide', payload: { id: 'x' } })).statusCode).toBe(404);
    expect((await (await mk(undefined)).inject({ method: 'GET', url: '/api/v1/facilities/requests' })).statusCode).toBe(409);
  });
  it('proces: jeden krok approval na intent.facilities.lease; agenci z allowlisty narzedzi', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/facility-lease.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval').map((x) => x.intent_type)).toEqual([FACILITIES_LEASE_INTENT]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval'];
    for (const f of ['facilities-lease-drafter', 'facilities-desk']) {
      const a = parse(readFileSync(resolve(ROOT, `agents/facilities/${f}.yaml`), 'utf8')) as { max_autonomy: number; tools: string[] };
      expect(a.max_autonomy).toBe(1);
      for (const t of a.tools) expect(allow).toContain(t);
    }
  });
});
