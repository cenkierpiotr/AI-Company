import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import type { MgmtActor } from '../../src/mgmt-kit/index.js';
import { ItsmService } from '../../src/itsm/service.js';
import { InMemoryItsmStore } from '../../src/itsm/store.js';
import { registerItsmRoutes } from '../../src/itsm/routes.js';
import { isItsmEnabled, wireItsm } from '../../src/itsm/wire.js';
import { ITSM_CHANGE_INTENT } from '../../src/itsm/types.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN: MgmtActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: MgmtActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000512001' };
const REQ = '11111111-1111-4111-8111-111111111111';
const GHOST = '00000000-0000-4000-8000-00000000ffff';

function setup() {
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const store = new InMemoryItsmStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  let n = 0;
  const svc = new ItsmService({ clock, store, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, svc };
}
const tk = { kind: 'incident', title: 'Brak dostepu do poczty Lumera', priority: 'p1', requesterRef: REQ };
const chg = { kind: 'change', title: 'Aktualizacja serwera plikow', priority: 'p3', requesterRef: REQ };

describe('ITSM: zgloszenia i SLA', () => {
  it('otwarcie idempotentne w dniu, termin SLA z priorytetu, walidacja', async () => {
    const s = setup();
    const a = await s.svc.openTicket(tk, AGENT);
    const b = await s.svc.openTicket(tk, AGENT);
    expect(b.created).toBe(false);
    expect(b.ticket.id).toBe(a.ticket.id);
    expect(a.ticket.dueAt).toBe('2026-12-06T14:00:00.000Z');
    s.clock.set(new Date('2026-12-07T10:00:00Z'));
    expect((await s.svc.openTicket(tk, AGENT)).created).toBe(true);
    await expect(s.svc.openTicket({ ...tk, priority: 'p9' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.openTicket({ ...tk, title: ' ' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.openTicket({ ...tk, requesterRef: 'ala' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.openTicket({ ...tk, kind: 'x' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('cykl: start, rozwiazanie przez agenta, zamkniecie tylko czlowiek, raz', async () => {
    const s = setup();
    const { ticket: t } = await s.svc.openTicket(tk, AGENT);
    await expect(s.svc.closeTicket(t.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.startTicket(t.id, AGENT);
    await expect(s.svc.startTicket(t.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.resolveTicket(t.id, AGENT);
    await expect(s.svc.resolveTicket(t.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.closeTicket(t.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await s.svc.closeTicket(t.id, HUMAN)).toMatchObject({ status: 'closed', closedBy: HUMAN.id });
    await expect(s.svc.closeTicket(t.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.closeTicket(GHOST, HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('breaches: otwarte po terminie i rozwiazane po terminie; terminowe nie', async () => {
    const s = setup();
    const { ticket: a } = await s.svc.openTicket(tk, AGENT);
    const { ticket: b } = await s.svc.openTicket({ ...tk, title: 'Drugie', priority: 'p2' }, AGENT);
    expect(await s.svc.breaches()).toEqual([]);
    s.clock.set(new Date('2026-12-06T15:00:00Z'));
    expect((await s.svc.breaches()).map((x) => [x.ticket.id, x.overdueMinutes])).toEqual([[a.id, 60]]);
    await s.svc.resolveTicket(a.id, AGENT);
    s.clock.set(new Date('2026-12-06T20:00:00Z'));
    expect((await s.svc.breaches()).map((x) => [x.ticket.id, x.overdueMinutes])).toEqual([[a.id, 60], [b.id, 120]].sort((x, y) => (y[1] as number) - (x[1] as number)));
  });
});

describe('ITSM: zmiany', () => {
  it('zmiana tylko dla zgloszenia rodzaju change, idempotentna; agent proponuje, decyduje czlowiek', async () => {
    const s = setup();
    const { ticket: inc } = await s.svc.openTicket(tk, AGENT);
    await expect(s.svc.draftChange({ ticketId: inc.id, risk: 'low' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    const { ticket: t } = await s.svc.openTicket(chg, AGENT);
    await expect(s.svc.draftChange({ ticketId: t.id, risk: 'zero' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    const a = await s.svc.draftChange({ ticketId: t.id, risk: 'medium' }, AGENT);
    expect((await s.svc.draftChange({ ticketId: t.id, risk: 'medium' }, AGENT)).created).toBe(false);
    const { intentId } = await s.svc.proposeChange(a.change.id, AGENT);
    expect(s.inbox.items[0]).toMatchObject({ intentId, type: ITSM_CHANGE_INTENT, requiresContentPreview: true });
    await expect(s.svc.proposeChange(a.change.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.decideChange(a.change.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.markImplemented(a.change.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await s.svc.decideChange(a.change.id, true, HUMAN)).toMatchObject({ status: 'approved', decidedBy: HUMAN.id });
    await expect(s.svc.decideChange(a.change.id, true, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.markImplemented(a.change.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.resolveTicket(t.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await s.svc.markImplemented(a.change.id, HUMAN)).status).toBe('implemented');
    expect((await s.svc.resolveTicket(t.id, AGENT)).status).toBe('resolved');
    await expect(s.svc.decideChange(GHOST, true, HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('odrzucona zmiana jest ostateczna i pozwala rozwiazac zgloszenie', async () => {
    const s = setup();
    const { ticket: t } = await s.svc.openTicket(chg, AGENT);
    const { change } = await s.svc.draftChange({ ticketId: t.id, risk: 'high' }, AGENT);
    await s.svc.proposeChange(change.id, AGENT);
    expect((await s.svc.decideChange(change.id, false, HUMAN)).status).toBe('rejected');
    await expect(s.svc.markImplemented(change.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await s.svc.resolveTicket(t.id, AGENT)).status).toBe('resolved');
    await expect(s.svc.draftChange({ ticketId: t.id, risk: 'low' }, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('ITSM: trasy, wire, definicje', () => {
  const mk = (role: 'admin' | 'viewer' | 'compliance' | null, enabled = true) => {
    const s = setup();
    const app = Fastify();
    registerItsmRoutes(app, { ...(enabled ? { service: s.svc } : {}), authenticate: async () => (role ? { id: HUMAN.id, role } : undefined) });
    return app;
  };
  it('401, 403, 409 gdy wylaczony, 400 dla zlych danych, 200 dla admina', { timeout: 60000 }, async () => {
    const post = (a: ReturnType<typeof mk>, url: string, payload: unknown) => a.inject({ method: 'POST', url, payload: payload as object });
    expect((await post(mk(null), '/api/v1/itsm/tickets', tk)).statusCode).toBe(401);
    expect((await post(mk('viewer'), '/api/v1/itsm/tickets', tk)).statusCode).toBe(403);
    expect((await post(mk('compliance'), '/api/v1/itsm/tickets', tk)).statusCode).toBe(403);
    const off = await post(mk('admin', false), '/api/v1/itsm/tickets', tk);
    expect(off.statusCode).toBe(409);
    expect(off.json().code).toBe('ITSM_DISABLED');
    const admin = mk('admin');
    expect((await post(admin, '/api/v1/itsm/tickets', tk)).statusCode).toBe(200);
    expect((await post(admin, '/api/v1/itsm/tickets', { ...tk, priority: 'x' })).statusCode).toBe(400);
    expect((await post(admin, '/api/v1/itsm/tickets/close', { ticketId: GHOST })).statusCode).toBe(404);
    expect((await mk('compliance').inject({ method: 'GET', url: '/api/v1/itsm/sla/breaches' })).statusCode).toBe(200);
  });

  it('wire: domyslnie wylaczony, wlaczany ITSM_ENABLED=1', () => {
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date('2026-12-06T10:00:00Z')), inbox: new FakeInboxSink(), audit: new FakeAuditSink() };
    expect(isItsmEnabled({})).toBe(false);
    expect(wireItsm({ ...base, env: {} })).toBeUndefined();
    expect(wireItsm({ ...base, env: { ITSM_ENABLED: '1' } })?.service).toBeInstanceOf(ItsmService);
  });

  it('proces ma jeden krok approval na intent.itsm.change_approve; agent tylko z allowlisty narzedzi', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/itsm-change.yaml'), 'utf8')) as { steps: { kind: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval')).toEqual([{ id: 'approval', kind: 'approval', zone: 'critical', intent_type: ITSM_CHANGE_INTENT }]);
    const a = parse(readFileSync(resolve(ROOT, 'agents/itsm/itsm-dispatcher.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
    for (const t of a.tools) expect(['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric']).toContain(t);
  });
});
