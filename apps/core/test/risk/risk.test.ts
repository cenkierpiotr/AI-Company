import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakeDpiaPort, FakeProcessPort, FakeProjectPort } from '../../src/risk/ports.js';
import { registerRiskRoutes } from '../../src/risk/routes.js';
import { RiskError, RiskService, type RiskActor } from '../../src/risk/service.js';
import { InMemoryRiskStore } from '../../src/risk/store.js';
import { RISK_ACCEPT_INTENT } from '../../src/risk/types.js';
import { createRisk, isRiskEnabled } from '../../src/risk/wire.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN: RiskActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const OWNER: RiskActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000b2' };
const AGENT: RiskActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000000350' };
const DPIA = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const PROCESS = '33333333-3333-4333-8333-333333333333';

function setup() {
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const store = new InMemoryRiskStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const ports = { dpia: new FakeDpiaPort(), project: new FakeProjectPort(), process: new FakeProcessPort() };
  ports.dpia.items.set(DPIA, 'approved');
  ports.project.ids.add(PROJECT);
  ports.process.ids.add(PROCESS);
  let n = 0;
  const svc = new RiskService({ clock, store, inbox, audit, ports, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, ports, svc };
}

async function risk(s: ReturnType<typeof setup>, title = 'Awaria dostawcy chmury', category: 'it' | 'compliance' = 'it') {
  return (await s.svc.registerRisk({ title, category, ownerId: OWNER.id }, AGENT)).risk;
}

describe('risk: rejestr i ocena', () => {
  it('rejestracja jest idempotentna (ten sam wlasciciel, kategoria, tytul bez wielkosci liter)', async () => {
    const s = setup();
    const a = await risk(s);
    const b = await s.svc.registerRisk({ title: '  awaria DOSTAWCY chmury ', category: 'it', ownerId: OWNER.id }, AGENT);
    expect(b.created).toBe(false);
    expect(b.risk.id).toBe(a.id);
    expect(s.store.risks.size).toBe(1);
    expect(a.status).toBe('identified');
  });

  it('pusty tytul, zla kategoria i brak wlasciciela odrzucone', async () => {
    const s = setup();
    await expect(s.svc.registerRisk({ title: '   ', category: 'it', ownerId: OWNER.id }, AGENT)).rejects.toBeInstanceOf(RiskError);
    await expect(s.svc.registerRisk({ title: 'x'.repeat(201), category: 'it', ownerId: OWNER.id }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.registerRisk({ title: 'x', category: 'bogus' as never, ownerId: OWNER.id }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.registerRisk({ title: 'x', category: 'it', ownerId: '' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('ocena = prawdopodobienstwo x wplyw; skrajne wartosci i zle skale', async () => {
    const s = setup();
    const r = await risk(s);
    expect((await s.svc.assess(r.id, 5, 5, AGENT)).score).toBe(25);
    expect((await s.svc.assess(r.id, 1, 1, AGENT)).score).toBe(1);
    for (const [l, i] of [[0, 3], [6, 3], [3, 0], [2.5, 2], [Number.NaN, 2]] as const) await expect(s.svc.assess(r.id, l, i, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.assess('00000000-0000-4000-8000-0000000000ff', 2, 2, AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('mapa ciepla 5x5 liczy ocenione, pomija zamkniete i nieocenione', async () => {
    const s = setup();
    const a = await risk(s, 'A');
    const b = await risk(s, 'B');
    const c = await risk(s, 'C');
    await risk(s, 'D');
    await s.svc.assess(a.id, 2, 3, AGENT);
    await s.svc.assess(b.id, 2, 3, AGENT);
    await s.svc.assess(c.id, 5, 5, AGENT);
    await s.svc.closeRisk(c.id, HUMAN);
    const cells = await s.svc.heatMap();
    expect(cells).toHaveLength(25);
    expect(cells.find((x) => x.likelihood === 2 && x.impact === 3)?.count).toBe(2);
    expect(cells.reduce((n, x) => n + x.count, 0)).toBe(2);
  });
});

describe('risk: apetyt i akceptacja', () => {
  it('apetyt tylko czlowiek, zakres 1-25', async () => {
    const s = setup();
    await expect(s.svc.setAppetite('it', 10, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.setAppetite('it', 0, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.setAppetite('it', 26, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.setAppetite('zly' as never, 5, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    expect((await s.svc.setAppetite('it', 12, HUMAN)).maxScore).toBe(12);
  });

  it('przekroczenia apetytu: brak ustalonego apetytu = przekroczenie (fail closed)', async () => {
    const s = setup();
    const a = await risk(s, 'A');
    const b = await risk(s, 'B', 'compliance');
    await s.svc.assess(a.id, 3, 3, AGENT);
    await s.svc.assess(b.id, 1, 1, AGENT);
    await s.svc.setAppetite('it', 9, HUMAN);
    expect(await s.svc.appetiteBreaches()).toEqual([expect.objectContaining({ id: b.id })]);
    await s.svc.assess(a.id, 4, 3, AGENT);
    expect((await s.svc.appetiteBreaches()).map((r) => r.id).sort()).toEqual([a.id, b.id].sort());
  });

  it('agent proponuje akceptacje: tylko szkic w inboxie, status nie przechodzi na accepted', async () => {
    const s = setup();
    const r = await risk(s);
    await expect(s.svc.proposeTreatment(r.id, 'accept', AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.assess(r.id, 4, 4, AGENT);
    const res = await s.svc.proposeTreatment(r.id, 'accept', AGENT);
    expect(res.aboveAppetite).toBe(true);
    expect(res.risk.status).toBe('treatment_proposed');
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ type: RISK_ACCEPT_INTENT, agentId: AGENT.id, requiresContentPreview: true });
    await expect(s.svc.decideTreatment(r.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.store.getRisk(r.id))?.status).toBe('treatment_proposed');
  });

  it('wlasciciel nie akceptuje ryzyka powyzej apetytu, inny czlowiek tak', async () => {
    const s = setup();
    const r = await risk(s);
    await s.svc.assess(r.id, 4, 4, AGENT);
    await s.svc.proposeTreatment(r.id, 'accept', AGENT);
    await expect(s.svc.decideTreatment(r.id, OWNER)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const done = await s.svc.decideTreatment(r.id, HUMAN);
    expect(done).toMatchObject({ status: 'accepted', decidedBy: HUMAN.id });
    await expect(s.svc.decideTreatment(r.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('w ramach apetytu wlasciciel moze zaakceptowac; postepowanie mitigate konczy sie treated bez inboxu', async () => {
    const s = setup();
    await s.svc.setAppetite('it', 10, HUMAN);
    const r = await risk(s);
    await s.svc.assess(r.id, 2, 2, AGENT);
    await s.svc.proposeTreatment(r.id, 'accept', AGENT);
    expect((await s.svc.decideTreatment(r.id, OWNER)).status).toBe('accepted');
    const m = await risk(s, 'Inne');
    await s.svc.assess(m.id, 5, 5, AGENT);
    const p = await s.svc.proposeTreatment(m.id, 'mitigate', AGENT);
    expect(p.intentId).toBeNull();
    expect(s.inbox.items).toHaveLength(1);
    expect((await s.svc.decideTreatment(m.id, HUMAN)).status).toBe('treated');
  });

  it('ponowna ocena zeruje wczesniejsza decyzje; zamkniete ryzyko nie podlega zmianom', async () => {
    const s = setup();
    const r = await risk(s);
    await s.svc.assess(r.id, 2, 2, AGENT);
    await s.svc.proposeTreatment(r.id, 'mitigate', AGENT);
    await s.svc.decideTreatment(r.id, HUMAN);
    const again = await s.svc.assess(r.id, 3, 3, AGENT);
    expect(again).toMatchObject({ status: 'assessed', treatment: null, decidedBy: null });
    await expect(s.svc.closeRisk(r.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await s.svc.closeRisk(r.id, HUMAN);
    await expect(s.svc.assess(r.id, 1, 1, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.proposeTreatment(r.id, 'avoid', AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('audyt: kazda zmiana zapisana', async () => {
    const s = setup();
    const r = await risk(s);
    await s.svc.assess(r.id, 2, 2, AGENT);
    expect(s.audit.entries.map((e) => e.action)).toEqual(['risk.registered', 'risk.assessed']);
  });
});

describe('risk: powiazania z DPIA, projektami i procesami', () => {
  it('linkuje przez porty, idempotentnie; nieistniejacy obiekt = NOT_FOUND', async () => {
    const s = setup();
    const r = await risk(s);
    expect((await s.svc.linkRisk(r.id, 'project', PROJECT, AGENT)).created).toBe(true);
    expect((await s.svc.linkRisk(r.id, 'project', PROJECT, AGENT)).created).toBe(false);
    await s.svc.linkRisk(r.id, 'process', PROCESS, AGENT);
    await s.svc.linkRisk(r.id, 'dpia', DPIA, AGENT);
    expect(s.store.links).toHaveLength(3);
    await expect(s.svc.linkRisk(r.id, 'project', '44444444-4444-4444-8444-444444444444', AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(s.svc.linkRisk(r.id, 'dpia', '44444444-4444-4444-8444-444444444444', AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(s.svc.linkRisk(r.id, 'bogus' as never, PROJECT, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.linkRisk(r.id, 'project', '', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('ryzyka projektu posortowane po ocenie, bez zamknietych', async () => {
    const s = setup();
    const a = await risk(s, 'A');
    const b = await risk(s, 'B');
    const c = await risk(s, 'C');
    await s.svc.assess(a.id, 2, 2, AGENT);
    await s.svc.assess(b.id, 5, 4, AGENT);
    await s.svc.assess(c.id, 5, 5, AGENT);
    for (const x of [a, b, c]) await s.svc.linkRisk(x.id, 'project', PROJECT, AGENT);
    await s.svc.closeRisk(c.id, HUMAN);
    expect((await s.svc.risksFor('project', PROJECT)).map((r) => r.id)).toEqual([b.id, a.id]);
    expect(await s.svc.risksFor('process', PROCESS)).toEqual([]);
  });

  it('luki DPIA: wysokie ryzyko compliance bez zatwierdzonej DPIA', async () => {
    const s = setup();
    const r = await risk(s, 'Przetwarzanie profili', 'compliance');
    const low = await risk(s, 'Drobne', 'compliance');
    await s.svc.assess(r.id, 4, 4, AGENT);
    await s.svc.assess(low.id, 2, 2, AGENT);
    expect((await s.svc.dpiaGaps()).map((x) => x.id)).toEqual([r.id]);
    s.ports.dpia.items.set(DPIA, 'pending');
    await s.svc.linkRisk(r.id, 'dpia', DPIA, AGENT);
    expect(await s.svc.dpiaGaps()).toHaveLength(1);
    s.ports.dpia.items.set(DPIA, 'approved');
    expect(await s.svc.dpiaGaps()).toHaveLength(0);
    expect(await s.svc.dpiaStatuses(r.id)).toEqual([{ dpiaId: DPIA, status: 'approved' }]);
  });
});

describe('risk: trasy, wire i artefakty', () => {
  async function app(role: 'admin' | 'approver' | 'viewer' | 'compliance' | undefined, enabled = true) {
    const s = setup();
    const f = Fastify();
    registerRiskRoutes(f, { service: enabled ? s.svc : undefined, authenticate: async () => (role ? { id: HUMAN.id, role } : undefined) });
    return { f, s };
  }

  it('brak uwierzytelnienia = 401, viewer nie zapisuje (FORBIDDEN), ale czyta', async () => {
    expect((await (await app(undefined)).f.inject({ method: 'GET', url: '/api/v1/risk/heatmap' })).statusCode).toBe(401);
    const v = await app('viewer');
    const w = await v.f.inject({ method: 'POST', url: '/api/v1/risk/risks', payload: { title: 'x', category: 'it', ownerId: OWNER.id } });
    expect(w.statusCode).toBe(403);
    expect((await v.f.inject({ method: 'GET', url: '/api/v1/risk/heatmap' })).statusCode).toBe(200);
  });

  it('approver rejestruje i ocenia; zle dane = 400; modul wylaczony = 409', async () => {
    const a = await app('approver');
    const reg = await a.f.inject({ method: 'POST', url: '/api/v1/risk/risks', payload: { title: 'Wyciek danych', category: 'compliance', ownerId: OWNER.id } });
    expect(reg.statusCode).toBe(200);
    const id = (reg.json() as { risk: { id: string } }).risk.id;
    expect((await a.f.inject({ method: 'POST', url: '/api/v1/risk/assess', payload: { riskId: id, likelihood: 3, impact: 4 } })).statusCode).toBe(200);
    expect((await a.f.inject({ method: 'POST', url: '/api/v1/risk/assess', payload: { riskId: id, likelihood: 9, impact: 4 } })).statusCode).toBe(400);
    expect((await a.f.inject({ method: 'POST', url: '/api/v1/risk/assess', payload: { riskId: 'brak', likelihood: 1, impact: 1 } })).statusCode).toBe(404);
    expect((await (await app('admin', false)).f.inject({ method: 'GET', url: '/api/v1/risk/heatmap' })).statusCode).toBe(409);
  });

  it('modul domyslnie wylaczony flaga env', () => {
    const s = setup();
    const base = { db: { query: async () => ({ rows: [] }) }, clock: s.clock, inbox: s.inbox, audit: s.audit, ports: s.ports, store: s.store };
    expect(isRiskEnabled({})).toBe(false);
    expect(createRisk({ ...base, env: {} })).toBeUndefined();
    expect(createRisk({ ...base, env: { RISK_ENABLED: '1' } })?.service).toBeInstanceOf(RiskService);
  });

  it('proces konczy sie zatwierdzeniem czlowieka, agent ma autonomie 1 bez platnosci', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/risk-assessment.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    const last = proc.steps[proc.steps.length - 1];
    expect(last).toMatchObject({ kind: 'approval', intent_type: 'intent.risk.accept' });
    const a = parse(readFileSync(resolve(ROOT, 'agents/risk/risk-analyst.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
    expect(a.tools).not.toContain('execute_payment');
  });
});
