import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import type { MgmtActor } from '../../src/mgmt-kit/index.js';
import { BhpService, riskLevel } from '../../src/bhp-esg/service.js';
import { InMemoryBhpStore } from '../../src/bhp-esg/store.js';
import { registerBhpRoutes } from '../../src/bhp-esg/routes.js';
import { isBhpEnabled, wireBhp } from '../../src/bhp-esg/wire.js';
import { BHP_RISK_INTENT } from '../../src/bhp-esg/types.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN: MgmtActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: MgmtActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000513001' };
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const GHOST = '00000000-0000-4000-8000-00000000ffff';

function setup() {
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const store = new InMemoryBhpStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  let n = 0;
  const svc = new BhpService({ clock, store, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, svc };
}
const acc = { personRef: P1, occurredOn: '2026-12-05', category: 'fall', severity: 'minor' };

describe('BHP: wypadki', () => {
  it('zgloszenie idempotentne, retencja ustawiona, data z przyszlosci i zle wejscie odrzucone, audyt bez uuid osoby', async () => {
    const s = setup();
    const a = await s.svc.reportAccident(acc, AGENT);
    expect((await s.svc.reportAccident(acc, AGENT)).created).toBe(false);
    expect(s.store.accidents.rows.size).toBe(1);
    expect(a.accident.retentionUntil).toBe('2037-12-02');
    await expect(s.svc.reportAccident({ ...acc, occurredOn: '2026-12-07' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.reportAccident({ ...acc, occurredOn: '2026-13-01' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.reportAccident({ ...acc, category: 'x' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.reportAccident({ ...acc, personRef: 'jan' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    expect(JSON.stringify(s.audit.entries ?? s.audit)).not.toContain(P1);
  });

  it('badanie przez agenta, zamkniecie tylko czlowiek i dopiero po badaniu', async () => {
    const s = setup();
    const { accident: a } = await s.svc.reportAccident(acc, AGENT);
    await expect(s.svc.closeAccident(a.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.startInvestigation(a.id, AGENT);
    await expect(s.svc.startInvestigation(a.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.closeAccident(a.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await s.svc.closeAccident(a.id, HUMAN)).toMatchObject({ status: 'closed', closedBy: HUMAN.id });
    await expect(s.svc.closeAccident(a.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.closeAccident(GHOST, HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('purgeable: tylko zamkniete po terminie retencji', async () => {
    const s = setup();
    const { accident: a } = await s.svc.reportAccident(acc, AGENT);
    await s.svc.startInvestigation(a.id, AGENT);
    await s.svc.closeAccident(a.id, HUMAN);
    expect(await s.svc.purgeable()).toEqual([]);
    s.clock.set(new Date('2037-12-04T10:00:00Z'));
    expect((await s.svc.purgeable()).map((x) => x.id)).toEqual([a.id]);
  });
});

describe('BHP: szkolenia', () => {
  const tr = { personRef: P1, kind: 'initial', completedOn: '2026-01-10' };
  it('waznosc wyliczona z rodzaju, idempotencja, walidacja', async () => {
    const s = setup();
    const a = await s.svc.recordTraining(tr, AGENT);
    expect(a.training.validUntil).toBe('2027-01-10');
    expect((await s.svc.recordTraining(tr, AGENT)).created).toBe(false);
    await expect(s.svc.recordTraining({ ...tr, completedOn: '2026-12-07' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordTraining({ ...tr, kind: 'x' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.expiringTrainings(-1)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('expiring: wygasajace i wygasle, odnowione nie jest zglaszane', async () => {
    const s = setup();
    await s.svc.recordTraining(tr, AGENT);
    await s.svc.recordTraining({ personRef: P2, kind: 'periodic', completedOn: '2026-06-01' }, AGENT);
    expect((await s.svc.expiringTrainings(30)).map((x) => x.expired)).toEqual([]);
    expect((await s.svc.expiringTrainings(60)).map((x) => x.training.personRef)).toEqual([P1]);
    s.clock.set(new Date('2027-02-01T10:00:00Z'));
    expect((await s.svc.expiringTrainings(0)).map((x) => [x.training.personRef, x.expired])).toEqual([[P1, true]]);
    s.clock.set(new Date('2027-01-05T10:00:00Z'));
    await s.svc.recordTraining({ ...tr, kind: 'initial', completedOn: '2027-01-05' }, AGENT);
    s.clock.set(new Date('2027-02-01T10:00:00Z'));
    expect(await s.svc.expiringTrainings(0)).toEqual([]);
  });
});

describe('BHP: ocena ryzyka zawodowego', () => {
  const rk = { workplace: 'Magazyn Lumera', hazard: 'Praca wozkiem widlowym', probability: 3, severity: 5 };
  it('poziom z iloczynu, granice, idempotencja, walidacja skali', async () => {
    expect([riskLevel(6), riskLevel(7), riskLevel(14), riskLevel(15)]).toEqual(['low', 'medium', 'medium', 'high']);
    const s = setup();
    const a = await s.svc.assessRisk(rk, AGENT);
    expect(a.assessment).toMatchObject({ score: 15, level: 'high', status: 'draft' });
    expect((await s.svc.assessRisk(rk, AGENT)).created).toBe(false);
    await expect(s.svc.assessRisk({ ...rk, hazard: 'inne', probability: 0 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.assessRisk({ ...rk, hazard: 'inne', severity: 6 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.assessRisk({ ...rk, hazard: 'inne', severity: 2.5 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.assessRisk({ ...rk, workplace: ' ' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('agent proponuje (intent.bhp.risk_approve), zatwierdza tylko czlowiek; zatwierdzona niezmienna', async () => {
    const s = setup();
    const { assessment: a } = await s.svc.assessRisk(rk, AGENT);
    expect((await s.svc.reassessRisk(a.id, { probability: 1, severity: 2 }, AGENT)).level).toBe('low');
    const { intentId } = await s.svc.proposeRisk(a.id, AGENT);
    expect(s.inbox.items[0]).toMatchObject({ intentId, type: BHP_RISK_INTENT, requiresContentPreview: true });
    await expect(s.svc.reassessRisk(a.id, { probability: 5, severity: 5 }, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.decideRisk(a.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await s.svc.decideRisk(a.id, true, HUMAN)).toMatchObject({ status: 'approved', approvedBy: HUMAN.id });
    await expect(s.svc.decideRisk(a.id, true, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.proposeRisk(a.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.proposeRisk(GHOST, AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('zwrot wraca do szkicu', async () => {
    const s = setup();
    const { assessment: a } = await s.svc.assessRisk(rk, HUMAN);
    await s.svc.proposeRisk(a.id, HUMAN);
    expect((await s.svc.decideRisk(a.id, false, HUMAN)).status).toBe('draft');
  });
});

describe('ESG: wskazniki', () => {
  const ind = { code: 'E1', name: 'Zuzycie energii (indeks)', period: '2026', value: 120 };
  it('filar z kodu, idempotencja, nadpisanie szkicu, walidacja', async () => {
    const s = setup();
    const a = await s.svc.recordIndicator(ind, AGENT);
    expect(a.indicator.pillar).toBe('environmental');
    expect((await s.svc.recordIndicator(ind, AGENT)).created).toBe(false);
    expect((await s.svc.recordIndicator({ ...ind, value: 130 }, AGENT)).indicator.value).toBe(130);
    expect(s.store.esg.rows.size).toBe(1);
    expect((await s.svc.recordIndicator({ ...ind, code: 'S2' }, AGENT)).indicator.pillar).toBe('social');
    expect((await s.svc.recordIndicator({ ...ind, code: 'G3' }, AGENT)).indicator.pillar).toBe('governance');
    await expect(s.svc.recordIndicator({ ...ind, code: 'X1' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordIndicator({ ...ind, period: '26' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordIndicator({ ...ind, code: 'E2', value: -1 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordIndicator({ ...ind, code: 'E2', name: '' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('publikacja tylko czlowiek, raz; opublikowany niezmienny', async () => {
    const s = setup();
    const { indicator: i } = await s.svc.recordIndicator(ind, AGENT);
    await expect(s.svc.publishIndicator(i.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await s.svc.publishIndicator(i.id, HUMAN)).toMatchObject({ status: 'published', publishedBy: HUMAN.id });
    await expect(s.svc.publishIndicator(i.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.recordIndicator({ ...ind, value: 1 }, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.publishIndicator(GHOST, HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('BHP i ESG: trasy, wire, definicje', () => {
  const mk = (role: 'admin' | 'viewer' | 'compliance' | null, enabled = true) => {
    const s = setup();
    const app = Fastify();
    registerBhpRoutes(app, { ...(enabled ? { service: s.svc } : {}), authenticate: async () => (role ? { id: HUMAN.id, role } : undefined) });
    return app;
  };
  it('401, 403, 409 gdy wylaczony, 400 dla zlych danych, 200 dla admina', { timeout: 60000 }, async () => {
    const post = (a: ReturnType<typeof mk>, url: string, payload: unknown) => a.inject({ method: 'POST', url, payload: payload as object });
    expect((await post(mk(null), '/api/v1/bhp/accidents', acc)).statusCode).toBe(401);
    expect((await post(mk('viewer'), '/api/v1/bhp/accidents', acc)).statusCode).toBe(403);
    expect((await post(mk('compliance'), '/api/v1/bhp/accidents', acc)).statusCode).toBe(403);
    const off = await post(mk('admin', false), '/api/v1/bhp/accidents', acc);
    expect(off.statusCode).toBe(409);
    expect(off.json().code).toBe('BHP_DISABLED');
    const admin = mk('admin');
    expect((await post(admin, '/api/v1/bhp/accidents', acc)).statusCode).toBe(200);
    expect((await post(admin, '/api/v1/bhp/accidents', { ...acc, severity: 'x' })).statusCode).toBe(400);
    expect((await post(admin, '/api/v1/bhp/risks', { workplace: 'a', hazard: 'b', probability: 'duzo', severity: 2 })).statusCode).toBe(400);
    expect((await post(admin, '/api/v1/bhp/accidents/close', { accidentId: GHOST })).statusCode).toBe(404);
    expect((await mk('compliance').inject({ method: 'GET', url: '/api/v1/bhp/trainings/expiring?withinDays=30' })).statusCode).toBe(200);
    expect((await mk('compliance').inject({ method: 'GET', url: '/api/v1/bhp/trainings/expiring?withinDays=zzz' })).statusCode).toBe(400);
  });

  it('wire: domyslnie wylaczony, wlaczany BHP_ENABLED=1', () => {
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date('2026-12-06T10:00:00Z')), inbox: new FakeInboxSink(), audit: new FakeAuditSink() };
    expect(isBhpEnabled({})).toBe(false);
    expect(wireBhp({ ...base, env: {} })).toBeUndefined();
    expect(wireBhp({ ...base, env: { BHP_ENABLED: '1' } })?.service).toBeInstanceOf(BhpService);
  });

  it('proces ma jeden krok approval na intent.bhp.risk_approve; agent tylko z allowlisty narzedzi', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/bhp-risk-review.yaml'), 'utf8')) as { steps: { kind: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval')).toEqual([{ id: 'approval', kind: 'approval', zone: 'critical', intent_type: BHP_RISK_INTENT }]);
    const a = parse(readFileSync(resolve(ROOT, 'agents/bhp/bhp-inspector.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
    for (const t of a.tools) expect(['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric']).toContain(t);
  });
});
