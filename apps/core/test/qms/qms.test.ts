import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import type { MgmtActor } from '../../src/mgmt-kit/index.js';
import { QmsService } from '../../src/qms/service.js';
import { InMemoryQmsStore } from '../../src/qms/store.js';
import { registerQmsRoutes } from '../../src/qms/routes.js';
import { isQmsEnabled, wireQms } from '../../src/qms/wire.js';
import { QMS_REVIEW_INTENT } from '../../src/qms/types.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN: MgmtActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: MgmtActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000511001' };
const OWNER = '11111111-1111-4111-8111-111111111111';
const GHOST = '00000000-0000-4000-8000-00000000ffff';

function setup() {
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const store = new InMemoryQmsStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  let n = 0;
  const svc = new QmsService({ clock, store, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, svc };
}
const nc = { kind: 'supplier', title: 'Partia opakowan Lumera z ubytkiem', severity: 'major', ownerRef: OWNER };
const capa = (ncId: string, title = 'Audyt dostawcy') => ({ ncId, kind: 'corrective', title, ownerRef: OWNER, dueOn: '2026-12-20' });

describe('QMS: niezgodnosci i CAPA', () => {
  it('zgloszenie idempotentne po (rodzaj, tytul), walidacja wejscia', async () => {
    const s = setup();
    const a = await s.svc.reportNc(nc, AGENT);
    const b = await s.svc.reportNc(nc, AGENT);
    expect(b.created).toBe(false);
    expect(b.nc.id).toBe(a.nc.id);
    expect(s.store.ncs.rows.size).toBe(1);
    await expect(s.svc.reportNc({ ...nc, title: '  ' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.reportNc({ ...nc, severity: 'x' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.reportNc({ ...nc, ownerRef: 'jan' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.reportNc({ ...nc, title: 'x'.repeat(201) }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('CAPA: termin nie w przeszlosci, idempotencja, niezgodnosc przechodzi w analize', async () => {
    const s = setup();
    const { nc: n } = await s.svc.reportNc(nc, AGENT);
    await expect(s.svc.addCapa({ ...capa(n.id), dueOn: '2026-12-05' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addCapa({ ...capa(n.id), dueOn: '2026-02-30' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addCapa(capa(GHOST), AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const a = await s.svc.addCapa(capa(n.id), AGENT);
    expect((await s.svc.addCapa(capa(n.id), AGENT)).created).toBe(false);
    expect(a.capa.status).toBe('planned');
    expect(s.store.ncs.rows.get(n.id)?.status).toBe('analysis');
  });

  it('weryfikacja i zamkniecie tylko czlowiek, w kolejnosci; agent dostaje FORBIDDEN', async () => {
    const s = setup();
    const { nc: n } = await s.svc.reportNc(nc, AGENT);
    await expect(s.svc.closeNc(n.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    const { capa: c } = await s.svc.addCapa(capa(n.id), AGENT);
    await expect(s.svc.verifyCapa(c.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.verifyCapa(c.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.advanceCapa(c.id, 'planned', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await s.svc.advanceCapa(c.id, 'in_progress', AGENT);
    await expect(s.svc.advanceCapa(c.id, 'in_progress', AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.advanceCapa(c.id, 'done', AGENT);
    await expect(s.svc.closeNc(n.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.closeNc(n.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await s.svc.verifyCapa(c.id, HUMAN)).toMatchObject({ status: 'verified', verifiedBy: HUMAN.id, verifiedOn: '2026-12-06' });
    await expect(s.svc.verifyCapa(c.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.advanceCapa(c.id, 'done', AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await s.svc.closeNc(n.id, HUMAN)).toMatchObject({ status: 'closed', closedBy: HUMAN.id });
    await expect(s.svc.closeNc(n.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.addCapa(capa(n.id, 'Inne'), AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.closeNc(GHOST, HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('overdueCapas: po terminie i niezweryfikowane, od najstarszych', async () => {
    const s = setup();
    const { nc: n } = await s.svc.reportNc(nc, AGENT);
    await s.svc.addCapa({ ...capa(n.id, 'A'), dueOn: '2026-12-10' }, AGENT);
    await s.svc.addCapa({ ...capa(n.id, 'B'), dueOn: '2026-12-08' }, AGENT);
    expect(await s.svc.overdueCapas()).toEqual([]);
    s.clock.set(new Date('2026-12-12T10:00:00Z'));
    expect((await s.svc.overdueCapas()).map((c) => c.title)).toEqual(['B', 'A']);
  });
});

describe('QMS: przeglad zarzadzania', () => {
  it('okres RRRR-H1/H2, idempotentny; agent proponuje (intent.qms.review_approve), zatwierdza tylko czlowiek', async () => {
    const s = setup();
    await expect(s.svc.createReview('2026-H3', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    const { review: r } = await s.svc.createReview('2026-H2', AGENT);
    expect((await s.svc.createReview('2026-H2', AGENT)).created).toBe(false);
    const { nc: n } = await s.svc.reportNc(nc, AGENT);
    await s.svc.addCapa(capa(n.id), AGENT);
    const { intentId } = await s.svc.proposeReview(r.id, AGENT);
    expect(s.inbox.items[0]).toMatchObject({ intentId, type: QMS_REVIEW_INTENT, requiresContentPreview: true });
    expect(s.store.reviews.rows.get(r.id)).toMatchObject({ status: 'proposed', openNcCount: 1, openCapaCount: 1 });
    await expect(s.svc.proposeReview(r.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.decideReview(r.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await s.svc.decideReview(r.id, true, HUMAN)).toMatchObject({ status: 'approved', approvedBy: HUMAN.id });
    await expect(s.svc.decideReview(r.id, true, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.decideReview(GHOST, true, HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('zwrot wraca do wersji roboczej', async () => {
    const s = setup();
    const { review: r } = await s.svc.createReview('2026-H1', HUMAN);
    await s.svc.proposeReview(r.id, HUMAN);
    expect((await s.svc.decideReview(r.id, false, HUMAN)).status).toBe('draft');
  });
});

describe('QMS: trasy, wire, definicje', () => {
  const mk = (role: 'admin' | 'viewer' | 'compliance' | null, enabled = true) => {
    const s = setup();
    const app = Fastify();
    registerQmsRoutes(app, { ...(enabled ? { service: s.svc } : {}), authenticate: async () => (role ? { id: HUMAN.id, role } : undefined) });
    return app;
  };
  it('401, 403, 409 gdy wylaczony, 400 dla zlych danych, 200 dla admina', { timeout: 60000 }, async () => {
    const post = (a: ReturnType<typeof mk>, url: string, payload: unknown) => a.inject({ method: 'POST', url, payload: payload as object });
    expect((await post(mk(null), '/api/v1/qms/nc', nc)).statusCode).toBe(401);
    expect((await post(mk('viewer'), '/api/v1/qms/nc', nc)).statusCode).toBe(403);
    expect((await post(mk('compliance'), '/api/v1/qms/nc', nc)).statusCode).toBe(403);
    const off = await post(mk('admin', false), '/api/v1/qms/nc', nc);
    expect(off.statusCode).toBe(409);
    expect(off.json().code).toBe('QMS_DISABLED');
    const admin = mk('admin');
    expect((await post(admin, '/api/v1/qms/nc', nc)).statusCode).toBe(200);
    expect((await post(admin, '/api/v1/qms/nc', { ...nc, kind: 'x' })).statusCode).toBe(400);
    expect((await post(admin, '/api/v1/qms/nc/close', { ncId: GHOST })).statusCode).toBe(404);
    expect((await mk('compliance').inject({ method: 'GET', url: '/api/v1/qms/capa/overdue' })).statusCode).toBe(200);
    expect((await mk('viewer').inject({ method: 'GET', url: '/api/v1/qms/capa/overdue' })).statusCode).toBe(403);
  });

  it('wire: domyslnie wylaczony, wlaczany QMS_ENABLED=1', () => {
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date('2026-12-06T10:00:00Z')), inbox: new FakeInboxSink(), audit: new FakeAuditSink() };
    expect(isQmsEnabled({})).toBe(false);
    expect(wireQms({ ...base, env: {} })).toBeUndefined();
    expect(wireQms({ ...base, env: { QMS_ENABLED: '1' } })?.service).toBeInstanceOf(QmsService);
  });

  it('proces ma jeden krok approval na intent.qms.review_approve; agent tylko z allowlisty narzedzi', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/qms-review.yaml'), 'utf8')) as { steps: { kind: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval')).toEqual([{ id: 'approval', kind: 'approval', zone: 'critical', intent_type: QMS_REVIEW_INTENT }]);
    const a = parse(readFileSync(resolve(ROOT, 'agents/qms/qms-auditor.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
    for (const t of a.tools) expect(['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric']).toContain(t);
  });
});
