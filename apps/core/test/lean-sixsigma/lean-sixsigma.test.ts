import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakeKb } from '../../src/lean-sixsigma/ports.js';
import { registerLeanSixsigmaRoutes } from '../../src/lean-sixsigma/routes.js';
import { LeanSixsigmaService, type LeanSixsigmaActor } from '../../src/lean-sixsigma/service.js';
import { cp, cpk, dpmo, improvementPct, inverseNormalCdf, mean, pareto, sigmaLevel, stdDev } from '../../src/lean-sixsigma/stats.js';
import { InMemoryLeanSixsigmaStore } from '../../src/lean-sixsigma/store.js';
import { LEAN_GATE_INTENT } from '../../src/lean-sixsigma/types.js';
import { createLeanSixsigma, isLeanSixsigmaEnabled } from '../../src/lean-sixsigma/wire.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN: LeanSixsigmaActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: LeanSixsigmaActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000004935' };

function setup() {
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const store = new InMemoryLeanSixsigmaStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const kb = new FakeKb();
  let n = 0;
  const svc = new LeanSixsigmaService({ clock, store, kb, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { store, inbox, kb, svc };
}
const mk = (s: ReturnType<typeof setup>, full = true) =>
  s.svc.createProject({ title: 'Skrocenie czasu obslugi zgloszen Lumera', ...(full ? { problem: 'Sredni czas obslugi 48 h', goal: 'Do 24 h' } : {}) }, AGENT);

describe('lean-sixsigma: statystyka', () => {
  it('srednia i odchylenie probki, skrajne', () => {
    expect(mean([2, 4, 6])).toBe(4);
    expect(stdDev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.138, 3);
    expect(stdDev([5, 5, 5])).toBe(0);
    expect(() => stdDev([1])).toThrowError(/2 pomiary/);
    expect(() => mean([])).toThrowError();
    expect(() => mean([1, Number.NaN])).toThrowError();
  });
  it('DPMO i poziom sigma ze znanych wartosci', () => {
    expect(dpmo(34, 10000, 1000)).toBeCloseTo(3.4, 9);
    expect(dpmo(0, 10, 5)).toBe(0);
    expect(sigmaLevel(3.4)).toBeCloseTo(6, 3);
    expect(sigmaLevel(233)).toBeCloseTo(5, 2);
    expect(sigmaLevel(6210)).toBeCloseTo(4, 2);
    expect(sigmaLevel(66807)).toBeCloseTo(3, 2);
    expect(sigmaLevel(308537)).toBeCloseTo(2, 2);
    expect(sigmaLevel(0)).toBeNull();
    expect(sigmaLevel(1e6)).toBeNull();
    expect(() => sigmaLevel(-1)).toThrowError();
    expect(() => sigmaLevel(1e6 + 1)).toThrowError();
    expect(() => dpmo(1, 0, 5)).toThrowError(/Jednostki/);
    expect(() => dpmo(1, 5, 0)).toThrowError(/Okazje/);
    expect(() => dpmo(-1, 5, 1)).toThrowError();
    expect(() => dpmo(6, 5, 1)).toThrowError();
    expect(inverseNormalCdf(0.5)).toBeCloseTo(0, 12);
    expect(inverseNormalCdf(0.975)).toBeCloseTo(1.959964, 5);
    expect(() => inverseNormalCdf(1)).toThrowError();
  });
  it('Cp/Cpk i poprawa procentowa', () => {
    expect(cp(10, 4, 1)).toBe(1);
    expect(cpk(10, 4, 7, 1)).toBe(1);
    expect(cpk(10, 4, 8, 1)).toBeCloseTo(2 / 3, 9);
    expect(cp(10, 4, 0)).toBeNull();
    expect(cpk(10, 4, 7, 0)).toBeNull();
    expect(() => cp(4, 10, 1)).toThrowError();
    expect(() => cp(10, 4, -1)).toThrowError();
    expect(improvementPct(48, 24, 'lower_better')).toBe(50);
    expect(improvementPct(80, 92, 'higher_better')).toBe(15);
    expect(improvementPct(10, 12, 'lower_better')).toBe(-20);
    expect(() => improvementPct(0, 1, 'lower_better')).toThrowError(/zero/);
  });
  it('Pareto: sortowanie, udzial skumulowany, skrajne', () => {
    const p = pareto([
      { cause: 'Brak szkolenia', frequency: 10 },
      { cause: 'Reczne przepisywanie', frequency: 60 },
      { cause: 'Zle formularze', frequency: 30 },
    ]);
    expect(p.map((r) => r.cause)).toEqual(['Reczne przepisywanie', 'Zle formularze', 'Brak szkolenia']);
    expect(p.map((r) => r.cumulative)).toEqual([60, 90, 100]);
    expect(p[0]?.share).toBe(60);
    expect(pareto([])).toEqual([]);
    expect(pareto([{ cause: 'a', frequency: 0 }])[0]).toMatchObject({ share: 0, cumulative: 0 });
    expect(pareto([{ cause: 'b', frequency: 1 }, { cause: 'a', frequency: 1 }]).map((r) => r.cause)).toEqual(['a', 'b']);
    expect(pareto([{ cause: 'a', frequency: 1 }, { cause: 'b', frequency: 1 }, { cause: 'c', frequency: 1 }]).map((r) => r.cumulative)).toEqual([33.33, 66.67, 100]);
    expect(() => pareto([{ cause: 'x', frequency: -1 }])).toThrowError();
  });
});

describe('lean-sixsigma: projekt DMAIC', () => {
  it('happy path przez wszystkie bramki, tylko czlowiek zatwierdza', async () => {
    const s = setup();
    const { project: p } = await mk(s);
    // define -> measure
    const g1 = (await s.svc.proposeAdvance(p.id, AGENT)).gate;
    await expect(s.svc.decideGate(g1.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.decideGate(g1.id, true, HUMAN)).project.phase).toBe('measure');
    // measure -> analyze: wymaga wskaznika z baseline
    const { metric } = await s.svc.addMetric({ projectId: p.id, name: 'Czas obslugi', unit: 'h', direction: 'lower_better', target: 24 }, AGENT);
    await expect(s.svc.proposeAdvance(p.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.setBaseline(metric.id, 48, AGENT);
    await s.svc.recordMeasurement({ metricId: metric.id, stage: 'before', value: 48, measuredOn: '2026-11-01' }, AGENT);
    const g2 = (await s.svc.proposeAdvance(p.id, AGENT)).gate;
    await s.svc.decideGate(g2.id, true, HUMAN);
    // analyze -> improve: wymaga przyczyny zrodlowej
    const { cause } = await s.svc.addCause({ projectId: p.id, kind: 'pareto', cause: 'Reczne przepisywanie', frequency: 60 }, AGENT);
    await s.svc.addCause({ projectId: p.id, kind: 'why5', cause: 'Brak integracji', whyLevel: 3 }, AGENT);
    await expect(s.svc.proposeAdvance(p.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.markRootCause(cause.id, true, HUMAN);
    const g3 = (await s.svc.proposeAdvance(p.id, AGENT)).gate;
    await s.svc.decideGate(g3.id, true, HUMAN);
    // improve -> control: wymaga 'after'
    await expect(s.svc.proposeAdvance(p.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.recordMeasurement({ metricId: metric.id, stage: 'after', value: 24, measuredOn: '2026-12-01' }, AGENT);
    const g4 = (await s.svc.proposeAdvance(p.id, AGENT)).gate;
    await s.svc.decideGate(g4.id, true, HUMAN);
    const rep = await s.svc.metricReport(p.id);
    expect(rep[0]).toMatchObject({ beforeMean: 48, afterMean: 24, improvementPct: 50 });
    expect((await s.svc.paretoFor(p.id))[0]?.cumulative).toBe(100);
    // control -> closed
    const g5 = (await s.svc.proposeAdvance(p.id, HUMAN)).gate;
    expect((await s.svc.decideGate(g5.id, true, HUMAN)).project.phase).toBe('closed');
    await expect(s.svc.proposeAdvance(p.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.addMetric({ projectId: p.id, name: 'x', unit: 'h', direction: 'lower_better' }, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('define bez celu i problemu blokuje bramke; uzupelnienie karty ja odblokowuje', async () => {
    const s = setup();
    const { project: p } = await mk(s, false);
    await expect(s.svc.proposeAdvance(p.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.updateCharter(p.id, { problem: 'Dlugi czas', goal: 'Krotszy czas', sponsorRef: '11111111-1111-4111-8111-111111111111' }, HUMAN);
    expect((await s.svc.proposeAdvance(p.id, AGENT)).created).toBe(true);
  });
  it('propozycja jest idempotentna, trafia do inboxu jako intencja bramki; odrzucenie pozwala zaproponowac ponownie', async () => {
    const s = setup();
    const { project: p } = await mk(s);
    const a = await s.svc.proposeAdvance(p.id, AGENT);
    const b = await s.svc.proposeAdvance(p.id, AGENT);
    expect(b.created).toBe(false);
    expect(b.gate.id).toBe(a.gate.id);
    expect(s.inbox.items.filter((i) => i.type === LEAN_GATE_INTENT)).toHaveLength(1);
    await s.svc.decideGate(a.gate.id, false, HUMAN);
    await expect(s.svc.decideGate(a.gate.id, true, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await s.svc.metricReport(p.id)).length).toBe(0);
    const again = await s.svc.proposeAdvance(p.id, AGENT);
    expect(again.created).toBe(true);
    expect(again.gate.status).toBe('pending');
    expect(s.inbox.items.filter((i) => i.type === LEAN_GATE_INTENT)).toHaveLength(2);
  });
  it('idempotencja projektu, wskaznika, pomiaru, przyczyny; walidacja wejscia', async () => {
    const s = setup();
    const { project: p } = await mk(s);
    expect((await mk(s)).created).toBe(false);
    expect(s.store.projects.rows.size).toBe(1);
    const m = { projectId: p.id, name: 'Czas', unit: 'h', direction: 'lower_better' as const, baseline: 48 };
    const { metric } = await s.svc.addMetric(m, AGENT);
    expect((await s.svc.addMetric(m, AGENT)).created).toBe(false);
    const meas = { metricId: metric.id, stage: 'before' as const, value: 48, measuredOn: '2026-11-01' };
    await s.svc.recordMeasurement(meas, AGENT);
    expect((await s.svc.recordMeasurement(meas, AGENT)).created).toBe(false);
    await expect(s.svc.recordMeasurement({ ...meas, measuredOn: '2026-13-40' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordMeasurement({ ...meas, value: Number.NaN }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordMeasurement({ ...meas, stage: 'x' as never }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addMetric({ ...m, name: 'Inny', direction: 'x' as never }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addCause({ projectId: p.id, kind: 'why5', cause: 'x', whyLevel: 6 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addCause({ projectId: p.id, kind: 'pareto', cause: 'x', frequency: -1 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.createProject({ title: '   ' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.proposeAdvance('brak', AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('korzysci: grosze calkowite, potwierdza tylko czlowiek, publikacja do kb po zamknieciu i idempotentna', async () => {
    const s = setup();
    const { project: p } = await mk(s);
    await expect(s.svc.addBenefit({ projectId: p.id, description: 'Mniej nadgodzin', amountMinor: 10.5 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addBenefit({ projectId: p.id, description: 'Mniej nadgodzin', amountMinor: -1 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    const { benefit } = await s.svc.addBenefit({ projectId: p.id, description: 'Mniej nadgodzin', amountMinor: 1250000 }, AGENT);
    expect(benefit.status).toBe('draft');
    await expect(s.svc.confirmBenefit(benefit.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.confirmBenefit(benefit.id, HUMAN)).confirmedBy).toBe(HUMAN.id);
    await expect(s.svc.publishResults(p.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.store.projects.update(p.id, { phase: 'closed' });
    const a = await s.svc.publishResults(p.id, HUMAN);
    const b = await s.svc.publishResults(p.id, HUMAN);
    expect(a.kbRef).toBeTruthy();
    expect(b.kbRef).toBe(a.kbRef);
    expect(s.kb.published.size).toBe(1);
    expect([...s.kb.published.values()][0]?.summary).toContain('potwierdzona');
  });
});

describe('lean-sixsigma: wire, trasy i definicje', () => {
  it('modul wylaczony domyslnie', () => {
    expect(isLeanSixsigmaEnabled({})).toBe(false);
    expect(isLeanSixsigmaEnabled({ LEAN_SIXSIGMA_ENABLED: '1' })).toBe(true);
    const s = setup();
    expect(createLeanSixsigma({ db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date(0)), env: {}, inbox: s.inbox, audit: new FakeAuditSink() })).toBeUndefined();
    expect(createLeanSixsigma({ db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date(0)), env: { LEAN_SIXSIGMA_ENABLED: '1' }, inbox: s.inbox, audit: new FakeAuditSink() })?.service).toBeDefined();
  });
  it('trasy: 409 gdy modul wylaczony, 403 dla viewera, dziala dla admina', async () => {
    const s = setup();
    const off = Fastify();
    registerLeanSixsigmaRoutes(off, { authenticate: async () => ({ id: HUMAN.id, role: 'admin' }) });
    expect((await off.inject({ method: 'POST', url: '/api/v1/lean-sixsigma/projects', payload: { title: 'x' } })).statusCode).toBe(409);
    const on = Fastify();
    let role: 'admin' | 'viewer' = 'viewer';
    registerLeanSixsigmaRoutes(on, { service: s.svc, authenticate: async () => ({ id: HUMAN.id, role }) });
    expect((await on.inject({ method: 'POST', url: '/api/v1/lean-sixsigma/projects', payload: { title: 'x' } })).statusCode).toBe(403);
    role = 'admin';
    const r = await on.inject({ method: 'POST', url: '/api/v1/lean-sixsigma/projects', payload: { title: 'Projekt A', problem: 'p', goal: 'g' } });
    expect(r.statusCode).toBe(200);
    const id = (r.json() as { project: { id: string } }).project.id;
    const g = await on.inject({ method: 'POST', url: '/api/v1/lean-sixsigma/gates/propose', payload: { projectId: id } });
    expect(g.statusCode).toBe(200);
    expect((await on.inject({ method: 'POST', url: '/api/v1/lean-sixsigma/gates/propose', payload: { projectId: 'brak' } })).statusCode).toBe(404);
    expect((await on.inject({ method: 'GET', url: `/api/v1/lean-sixsigma/report?projectId=${id}` })).statusCode).toBe(200);
  });
  it('proces konczy sie zatwierdzeniem czlowieka, agent max_autonomy 1 bez platnosci', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/lean-sixsigma-gate.yaml'), 'utf8')) as { id: string; trigger: { event_type: string }; steps: { kind: string; intent_type?: string }[] };
    const last = proc.steps[proc.steps.length - 1];
    expect(last?.kind).toBe('approval');
    expect(last?.intent_type).toBe(LEAN_GATE_INTENT);
    expect(proc.trigger.event_type).toMatch(/^evt\.lean_sixsigma\./);
    expect(proc.id).toBe('00000000-0000-4000-8000-000000004955');
    const a = parse(readFileSync(resolve(ROOT, 'agents/lean-sixsigma/dmaic-analyst.yaml'), 'utf8')) as { max_autonomy: number; tools: string[]; skill_version_ids: string[] };
    expect(a.max_autonomy).toBeLessThanOrEqual(1);
    expect(a.tools).not.toContain('execute_payment');
    expect(a.skill_version_ids).toContain('00000000-0000-4000-8000-000000004945');
  });
});
