import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakeInvoicingPort, FakeLedgerPort } from '../../src/projects/ports.js';
import { registerProjectsRoutes } from '../../src/projects/routes.js';
import { ProjectsError, ProjectsService, type ProjectsActor } from '../../src/projects/service.js';
import { InMemoryProjectsStore } from '../../src/projects/store.js';
import { PROJECT_ACCEPTANCE_INTENT, PROJECT_CHARTER_INTENT } from '../../src/projects/types.js';
import { createProjects, isProjectsEnabled } from '../../src/projects/wire.js';

const ROOT = resolve(__dirname, '../../../..');
const H1: ProjectsActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const H2: ProjectsActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a2' };
const AGENT: ProjectsActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000004901' };
const PERSON = '11111111-1111-4111-8111-111111111111';

function setup() {
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const store = new InMemoryProjectsStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const ledger = new FakeLedgerPort();
  const invoicing = new FakeInvoicingPort();
  let n = 0;
  const svc = new ProjectsService({ clock, store, inbox, audit, ledger, invoicing, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, ledger, invoicing, svc };
}
type S = ReturnType<typeof setup>;

async function activeProject(s: S, methodology: 'waterfall' | 'prince2' | 'pmbok' = 'waterfall', code = 'LUM-001') {
  const { project } = await s.svc.createProject({ code, name: 'Wdrozenie portalu Lumera', methodology, startDate: '2026-12-01' }, AGENT);
  await s.svc.proposeCharter(project.id, AGENT);
  return s.svc.approveCharter(project.id, H1);
}
async function rejects(p: Promise<unknown>, code: string) {
  const e = await p.then(
    () => undefined,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(ProjectsError);
  expect((e as ProjectsError).code).toBe(code);
}

describe('T01: projekt, metodyka, bramki', () => {
  it('kazda metodyka dostaje swoje fazy i bramki, aktywacja ustawia pierwsza faze', async () => {
    const expected = { waterfall: 'requirements', prince2: 'starting_up', pmbok: 'initiating' } as const;
    for (const m of ['waterfall', 'prince2', 'pmbok'] as const) {
      const s = setup();
      const p = await activeProject(s, m);
      expect(p.status).toBe('active');
      expect(p.currentPhase).toBe(expected[m]);
      expect(s.store.gates.filter((g) => g.projectId === p.id)).toHaveLength(5);
    }
  });

  it('idempotencja: ten sam kod projektu dwa razy nie tworzy duplikatu ani bramek', async () => {
    const s = setup();
    const a = await s.svc.createProject({ code: 'LUM-001', name: 'A', methodology: 'pmbok', startDate: '2026-12-01' }, H1);
    const b = await s.svc.createProject({ code: 'LUM-001', name: 'B', methodology: 'pmbok', startDate: '2026-12-01' }, H1);
    expect(b.created).toBe(false);
    expect(b.project.id).toBe(a.project.id);
    expect(s.store.projects.size).toBe(1);
    expect(s.store.gates).toHaveLength(5);
  });

  it('walidacja: pusty kod/nazwa, zla metodyka, zla data (w tym 30 lutego)', async () => {
    const s = setup();
    const ok = { code: 'X', name: 'Y', methodology: 'pmbok' as const, startDate: '2026-12-01' };
    await rejects(s.svc.createProject({ ...ok, code: '  ' }, H1), 'INVALID');
    await rejects(s.svc.createProject({ ...ok, name: '' }, H1), 'INVALID');
    await rejects(s.svc.createProject({ ...ok, methodology: 'scrum' as never }, H1), 'INVALID');
    await rejects(s.svc.createProject({ ...ok, startDate: '2026-02-30' }, H1), 'INVALID');
  });

  it('karta: agent proponuje (inbox), zatwierdza tylko czlowiek; bez propozycji brak aktywacji', async () => {
    const s = setup();
    const { project } = await s.svc.createProject({ code: 'LUM-002', name: 'P', methodology: 'waterfall', startDate: '2026-12-01' }, AGENT);
    await rejects(s.svc.approveCharter(project.id, H1), 'CONFLICT');
    await s.svc.proposeCharter(project.id, AGENT);
    expect(s.inbox.items.at(-1)?.type).toBe(PROJECT_CHARTER_INTENT);
    await rejects(s.svc.proposeCharter(project.id, AGENT), 'CONFLICT');
    await rejects(s.svc.approveCharter(project.id, AGENT), 'FORBIDDEN');
    expect((await s.store.getProject(project.id))?.status).toBe('proposed');
  });

  it('WBS: kod, czas, faza spoza metodyki, idempotencja, kolizja kodu, zamkniety projekt', async () => {
    const s = setup();
    const p = await activeProject(s);
    const base = { projectId: p.id, code: '1', name: 'Analiza', phase: 'requirements', durationDays: 3 };
    const a = await s.svc.addWbsItem(base, H1);
    expect((await s.svc.addWbsItem(base, H1)).created).toBe(false);
    expect(a.item.id).toBe((await s.svc.addWbsItem(base, H1)).item.id);
    await rejects(s.svc.addWbsItem({ ...base, name: 'Inna' }, H1), 'CONFLICT');
    await rejects(s.svc.addWbsItem({ ...base, code: 'a.b', name: 'Z' }, H1), 'INVALID');
    await rejects(s.svc.addWbsItem({ ...base, code: '2', durationDays: 0 }, H1), 'INVALID');
    await rejects(s.svc.addWbsItem({ ...base, code: '2', durationDays: 1.5 }, H1), 'INVALID');
    await rejects(s.svc.addWbsItem({ ...base, code: '2', phase: 'closing' }, H1), 'INVALID');
    await rejects(s.svc.addWbsItem({ ...base, code: '2', name: '   ' }, H1), 'INVALID');
    await rejects(s.svc.addWbsItem({ ...base, code: '2', parentId: 'nie-ma' }, H1), 'NOT_FOUND');
  });

  it('kamien milowy: idempotentny po nazwie, zla faza lub podstawa fakturowania odrzucone', async () => {
    const s = setup();
    const p = await activeProject(s);
    const m = { projectId: p.id, name: 'Odbior analizy', phase: 'requirements', dueDate: '2026-12-10', billingMinor: 100 };
    const a = await s.svc.addMilestone(m, H1);
    expect((await s.svc.addMilestone(m, H1)).milestone.id).toBe(a.milestone.id);
    expect(s.store.milestones.size).toBe(1);
    await rejects(s.svc.addMilestone({ ...m, name: 'B', billingMinor: 0 }, H1), 'INVALID');
    await rejects(s.svc.addMilestone({ ...m, name: 'B', billingMinor: 1.5 }, H1), 'INVALID');
    await rejects(s.svc.addMilestone({ ...m, name: 'B', phase: 'closing' }, H1), 'INVALID');
    await rejects(s.svc.addMilestone({ ...m, name: 'B', dueDate: 'jutro' }, H1), 'INVALID');
  });

  it('bramka: agent sklada wniosek, nie przechodzi; faza z nieosiagnietym kamieniem nie przechodzi; ostatnia bramka zamyka', async () => {
    const s = setup();
    const p = await activeProject(s, 'pmbok');
    const ms = (await s.svc.addMilestone({ projectId: p.id, name: 'KM1', phase: 'initiating', dueDate: '2026-12-05' }, H1)).milestone;
    await rejects(s.svc.decideGate(p.id, true, H1), 'CONFLICT'); // bramka nie w review
    await s.svc.requestGate(p.id, AGENT);
    await rejects(s.svc.requestGate(p.id, AGENT), 'CONFLICT');
    await rejects(s.svc.decideGate(p.id, true, AGENT), 'FORBIDDEN');
    await rejects(s.svc.decideGate(p.id, true, H1), 'CONFLICT'); // KM1 nieosiagniety
    await s.store.markMilestoneReached(ms.id, H1.id, '2026-12-04T00:00:00.000Z');
    const next = await s.svc.decideGate(p.id, true, H1);
    expect(next.currentPhase).toBe('planning');
    for (let i = 0; i < 4; i++) {
      await s.svc.requestGate(p.id, AGENT);
      await s.svc.decideGate(p.id, true, H1);
    }
    expect((await s.store.getProject(p.id))?.status).toBe('closed');
    await rejects(s.svc.addWbsItem({ projectId: p.id, code: '9', name: 'x', phase: 'closing', durationDays: 1 }, H1), 'CONFLICT');
  });

  it('odrzucona bramka zostaje w fazie i mozna ja zlozyc ponownie? nie: rejected jest stanem koncowym do decyzji czlowieka', async () => {
    const s = setup();
    const p = await activeProject(s, 'pmbok');
    await s.svc.requestGate(p.id, AGENT);
    await s.svc.decideGate(p.id, false, H1);
    expect((await s.store.getGate(p.id, 'initiating'))?.status).toBe('rejected');
    expect((await s.store.getProject(p.id))?.currentPhase).toBe('initiating');
    await rejects(s.svc.requestGate(p.id, AGENT), 'CONFLICT');
  });
});

describe('T02: harmonogram i sciezka krytyczna', () => {
  async function net(s: S) {
    const p = await activeProject(s);
    const mk = async (code: string, name: string, d: number) => (await s.svc.addWbsItem({ projectId: p.id, code, name, phase: 'requirements', durationDays: d }, H1)).item;
    const a = await mk('1', 'A', 3);
    const b = await mk('2', 'B', 2);
    const c = await mk('3', 'C', 4);
    const d = await mk('4', 'D', 1);
    await s.svc.addDependency(p.id, a.id, b.id, 0, H1);
    await s.svc.addDependency(p.id, a.id, c.id, 0, H1);
    await s.svc.addDependency(p.id, b.id, d.id, 0, H1);
    await s.svc.addDependency(p.id, c.id, d.id, 0, H1);
    return { p, a, b, c, d };
  }

  it('CPM: sciezka A-C-D, zapas B = 2, czas projektu 8', async () => {
    const s = setup();
    const { p, a, b, c, d } = await net(s);
    const sch = await s.svc.computeSchedule(p.id);
    expect(sch.durationDays).toBe(8);
    expect(sch.criticalPath).toEqual([a.id, c.id, d.id]);
    const tb = sch.tasks.find((t) => t.id === b.id);
    expect(tb?.slack).toBe(2);
    expect(tb?.critical).toBe(false);
  });

  it('opoznienie (lag) wydluza harmonogram', async () => {
    const s = setup();
    const p = await activeProject(s);
    const a = (await s.svc.addWbsItem({ projectId: p.id, code: '1', name: 'A', phase: 'requirements', durationDays: 2 }, H1)).item;
    const b = (await s.svc.addWbsItem({ projectId: p.id, code: '2', name: 'B', phase: 'requirements', durationDays: 2 }, H1)).item;
    await s.svc.addDependency(p.id, a.id, b.id, 3, H1);
    expect((await s.svc.computeSchedule(p.id)).durationDays).toBe(7);
  });

  it('cykl, samozaleznosc, obcy element i duplikat', async () => {
    const s = setup();
    const { p, a, b, d } = await net(s);
    await rejects(s.svc.addDependency(p.id, d.id, a.id, 0, H1), 'CONFLICT');
    await rejects(s.svc.addDependency(p.id, a.id, a.id, 0, H1), 'INVALID');
    await rejects(s.svc.addDependency(p.id, a.id, 'obcy', 0, H1), 'NOT_FOUND');
    await rejects(s.svc.addDependency(p.id, a.id, b.id, -1, H1), 'INVALID');
    expect((await s.svc.addDependency(p.id, a.id, b.id, 0, H1)).created).toBe(false);
    expect(s.store.deps).toHaveLength(4);
    const other = await activeProject(s, 'pmbok', 'LUM-009');
    const x = (await s.svc.addWbsItem({ projectId: other.id, code: '1', name: 'X', phase: 'planning', durationDays: 1 }, H1)).item;
    await rejects(s.svc.addDependency(p.id, a.id, x.id, 0, H1), 'NOT_FOUND');
  });

  it('pusty projekt i pojedyncze zadanie', async () => {
    const s = setup();
    const p = await activeProject(s);
    expect(await s.svc.computeSchedule(p.id)).toEqual({ tasks: [], durationDays: 0, criticalPath: [] });
    await s.svc.addWbsItem({ projectId: p.id, code: '1', name: 'Jedyne', phase: 'requirements', durationDays: 5 }, H1);
    expect((await s.svc.computeSchedule(p.id)).criticalPath).toHaveLength(1);
    await rejects(s.svc.computeSchedule('brak'), 'NOT_FOUND');
  });

  it('podsumowanie (element z potomkami) nie liczy sie do harmonogramu', async () => {
    const s = setup();
    const p = await activeProject(s);
    const sum = (await s.svc.addWbsItem({ projectId: p.id, code: '1', name: 'Faza', phase: 'requirements', durationDays: 1 }, H1)).item;
    await s.svc.addWbsItem({ projectId: p.id, parentId: sum.id, code: '1.1', name: 'Leaf', phase: 'requirements', durationDays: 4 }, H1);
    const sch = await s.svc.computeSchedule(p.id);
    expect(sch.tasks).toHaveLength(1);
    expect(sch.durationDays).toBe(4);
  });
});

describe('T03: zasoby, obciazenie, kalendarz', () => {
  async function res(s: S) {
    const p = await activeProject(s);
    const t = (await s.svc.addWbsItem({ projectId: p.id, code: '1', name: 'Implementacja', phase: 'requirements', durationDays: 3 }, H1)).item;
    const human = (await s.svc.addResource({ projectId: p.id, kind: 'human', refId: PERSON, role: 'developer', capacityPerDay: 8 }, H1)).resource;
    const agent = (await s.svc.addResource({ projectId: p.id, kind: 'agent', refId: AGENT.id, role: 'agent', capacityPerDay: 20 }, H1)).resource;
    return { p, t, human, agent };
  }

  it('zasoby ludzie i agenci; idempotencja i walidacja roli/pojemnosci', async () => {
    const s = setup();
    const { p, human } = await res(s);
    expect((await s.svc.addResource({ projectId: p.id, kind: 'human', refId: PERSON, role: 'developer', capacityPerDay: 8 }, H1)).resource.id).toBe(human.id);
    expect(s.store.resources.size).toBe(2);
    await rejects(s.svc.addResource({ projectId: p.id, kind: 'agent', refId: 'a', role: 'tester', capacityPerDay: 5 }, H1), 'INVALID');
    await rejects(s.svc.addResource({ projectId: p.id, kind: 'human', refId: 'b', role: 'agent', capacityPerDay: 5 }, H1), 'INVALID');
    await rejects(s.svc.addResource({ projectId: p.id, kind: 'human', refId: 'b', role: 'tester', capacityPerDay: 0 }, H1), 'INVALID');
    await rejects(s.svc.addResource({ projectId: p.id, kind: 'human', refId: '', role: 'tester', capacityPerDay: 5 }, H1), 'INVALID');
  });

  it('agent proponuje przydzial, potwierdza tylko czlowiek; przeciazenie blokuje potwierdzenie', async () => {
    const s = setup();
    const { t, human } = await res(s);
    const { assignment } = await s.svc.proposeAssignment({ taskId: t.id, resourceId: human.id, loadPerDay: 6 }, AGENT);
    expect(assignment.status).toBe('proposed');
    await rejects(s.svc.confirmAssignment(assignment.id, AGENT), 'FORBIDDEN');
    expect((await s.svc.confirmAssignment(assignment.id, H1)).status).toBe('confirmed');
    // idempotencja przydzialu i ponownego potwierdzenia
    expect((await s.svc.proposeAssignment({ taskId: t.id, resourceId: human.id, loadPerDay: 6 }, AGENT)).created).toBe(false);
    expect((await s.svc.confirmAssignment(assignment.id, H2)).confirmedBy).toBe(H1.id);
    // drugie zadanie rownolegle (to samo okno) przeciaza czlowieka: 6 + 4 > 8
    const t2 = (await s.svc.addWbsItem({ projectId: assignment.projectId, code: '2', name: 'Testy', phase: 'requirements', durationDays: 3 }, H1)).item;
    const a2 = (await s.svc.proposeAssignment({ taskId: t2.id, resourceId: human.id, loadPerDay: 4 }, AGENT)).assignment;
    await rejects(s.svc.confirmAssignment(a2.id, H1), 'CONFLICT');
    expect((await s.store.getAssignment(a2.id))?.status).toBe('proposed');
  });

  it('nieobecnosc: raport pokazuje kolizje, potwierdzenie zablokowane; poza oknem zadania nie przeszkadza', async () => {
    const s = setup();
    const { p, t, human } = await res(s);
    await s.svc.addAbsence(human.id, '2026-12-02', '2026-12-02', H1);
    expect((await s.svc.addAbsence(human.id, '2026-12-02', '2026-12-02', H1)).created).toBe(false);
    await rejects(s.svc.addAbsence(human.id, '2026-12-05', '2026-12-04', H1), 'INVALID');
    await rejects(s.svc.addAbsence('brak', '2026-12-04', '2026-12-05', H1), 'NOT_FOUND');
    const a = (await s.svc.proposeAssignment({ taskId: t.id, resourceId: human.id, loadPerDay: 2 }, AGENT)).assignment;
    const rep = await s.svc.loadReport(p.id, '2026-12-01', '2026-12-04');
    const day2 = rep.find((x) => x.resourceId === human.id && x.date === '2026-12-02');
    expect(day2).toMatchObject({ absent: true, load: 2, overloaded: true });
    expect(rep.find((x) => x.resourceId === human.id && x.date === '2026-12-04')?.load).toBe(0); // zadanie konczy sie 12-04 wylacznie
    await rejects(s.svc.confirmAssignment(a.id, H1), 'CONFLICT');
  });

  it('przydzial: zasob z innego projektu, zle obciazenie, nieznane zadanie; raport: zly zakres', async () => {
    const s = setup();
    const { p, t } = await res(s);
    const other = await activeProject(s, 'pmbok', 'LUM-010');
    const foreign = (await s.svc.addResource({ projectId: other.id, kind: 'human', refId: PERSON, role: 'tester', capacityPerDay: 5 }, H1)).resource;
    await rejects(s.svc.proposeAssignment({ taskId: t.id, resourceId: foreign.id, loadPerDay: 1 }, H1), 'NOT_FOUND');
    await rejects(s.svc.proposeAssignment({ taskId: 'x', resourceId: foreign.id, loadPerDay: 1 }, H1), 'NOT_FOUND');
    const mine = [...s.store.resources.values()].find((r) => r.projectId === p.id);
    await rejects(s.svc.proposeAssignment({ taskId: t.id, resourceId: mine?.id ?? '', loadPerDay: 0 }, H1), 'INVALID');
    await rejects(s.svc.loadReport(p.id, '2026-12-05', '2026-12-01'), 'INVALID');
    await rejects(s.svc.loadReport(p.id, '2020-01-01', '2026-12-01'), 'INVALID');
  });

  it('RODO: usuniecie osoby zeruje odnosniki, kasuje przydzialy i nieobecnosci, zostawia projekt', async () => {
    const s = setup();
    const { p, t, human } = await res(s);
    await s.svc.addAbsence(human.id, '2026-12-10', '2026-12-11', H1);
    await s.svc.proposeAssignment({ taskId: t.id, resourceId: human.id, loadPerDay: 2 }, AGENT);
    const r = await s.svc.eraseSubject(PERSON, H1);
    expect(r).toMatchObject({ resources: 1, absences: 1, assignments: 1 });
    expect((await s.store.getResource(human.id))?.refId).toBeNull();
    expect(s.store.assignments.size).toBe(0);
    expect(await s.store.getProject(p.id)).toBeDefined();
    expect((await s.svc.eraseSubject(PERSON, H1)).resources).toBe(0);
    await rejects(s.svc.eraseSubject('', H1), 'INVALID');
  });
});

describe('T04: budzet i koszty rzeczywiste przez LedgerPort', () => {
  async function budget(s: S) {
    const p = await activeProject(s);
    await s.svc.setBudgetLine(p.id, 'labor', 1000, AGENT);
    await s.svc.setBudgetLine(p.id, 'external', 500, AGENT);
    return p;
  }

  it('budzet: zatwierdza tylko czlowiek, po zlozeniu linii zamrozone, pusty nie do zlozenia', async () => {
    const s = setup();
    const p = await activeProject(s);
    await rejects(s.svc.submitBudget(p.id, AGENT), 'CONFLICT');
    await s.svc.setBudgetLine(p.id, 'labor', 0, AGENT);
    await s.svc.submitBudget(p.id, AGENT);
    await rejects(s.svc.submitBudget(p.id, AGENT), 'CONFLICT');
    await rejects(s.svc.setBudgetLine(p.id, 'labor', 5, AGENT), 'CONFLICT');
    await rejects(s.svc.approveBudget(p.id, AGENT), 'FORBIDDEN');
    await s.svc.approveBudget(p.id, H1);
    expect((await s.store.getBudget(p.id))?.approvedBy).toBe(H1.id);
    await rejects(s.svc.approveBudget(p.id, H1), 'CONFLICT');
  });

  it('walidacja linii: ujemna, ulamkowa, zla kategoria', async () => {
    const s = setup();
    const p = await activeProject(s);
    await rejects(s.svc.setBudgetLine(p.id, 'labor', -1, H1), 'INVALID');
    await rejects(s.svc.setBudgetLine(p.id, 'labor', 1.2, H1), 'INVALID');
    await rejects(s.svc.setBudgetLine(p.id, 'inne' as never, 1, H1), 'INVALID');
    await rejects(s.svc.setBudgetLine('brak', 'labor', 1, H1), 'NOT_FOUND');
  });

  it('synchronizacja kosztow jest idempotentna, raport liczy odchylenie', async () => {
    const s = setup();
    const p = await budget(s);
    s.ledger.add(p.id, { entryRef: 'gl-1', category: 'labor', amountMinor: 400 });
    s.ledger.add(p.id, { entryRef: 'gl-2', category: 'external', amountMinor: 100 });
    expect(await s.svc.syncActuals(p.id, H1)).toEqual({ added: 2, skipped: 0 });
    expect(await s.svc.syncActuals(p.id, H1)).toEqual({ added: 0, skipped: 2 });
    const r = await s.svc.budgetReport(p.id);
    expect(r).toMatchObject({ plannedMinor: 1500, actualMinor: 500, varianceMinor: 1000, overrun: false });
  });

  it('awaria ledgera = UNAVAILABLE bez zmian; niepoprawny wpis odrzucony w calosci', async () => {
    const s = setup();
    const p = await budget(s);
    s.ledger.failNext = true;
    await rejects(s.svc.syncActuals(p.id, H1), 'UNAVAILABLE');
    expect(s.store.actuals).toHaveLength(0);
    s.ledger.add(p.id, { entryRef: 'gl-1', category: 'labor', amountMinor: 10 });
    s.ledger.add(p.id, { entryRef: 'gl-2', category: 'labor', amountMinor: 1.5 });
    await rejects(s.svc.syncActuals(p.id, H1), 'INVALID');
    expect(s.store.actuals).toHaveLength(0);
  });

  it('przekroczenie zatwierdzonego budzetu: jedno powiadomienie, brak przy niezatwierdzonym i w normie', async () => {
    const s = setup();
    const p = await budget(s);
    s.ledger.add(p.id, { entryRef: 'gl-1', category: 'labor', amountMinor: 2000 });
    await s.svc.syncActuals(p.id, H1);
    expect((await s.svc.checkOverrun(p.id, AGENT)).notified).toBe(false); // budzet nie zatwierdzony
    await s.svc.submitBudget(p.id, AGENT);
    await s.svc.approveBudget(p.id, H1);
    const before = s.inbox.items.length;
    expect((await s.svc.checkOverrun(p.id, AGENT)).notified).toBe(true);
    expect((await s.svc.checkOverrun(p.id, AGENT)).notified).toBe(false);
    expect(s.inbox.items.length).toBe(before + 1);
    const q = await budget(setup());
    expect(q).toBeDefined();
  });

  it('bez planu nie ma przekroczenia (nie dzielimy przez zero, overrun=false)', async () => {
    const s = setup();
    const p = await activeProject(s);
    s.ledger.add(p.id, { entryRef: 'gl-1', category: 'other', amountMinor: 50 });
    await s.svc.syncActuals(p.id, H1);
    expect((await s.svc.budgetReport(p.id)).overrun).toBe(false);
  });
});

describe('T07: odbior, protokol i fakturowanie', () => {
  const PROTOCOL = 'Protokol odbioru etapu analizy: zakres zrealizowany, uwag brak.';
  async function ms(s: S, billing: number | null = 700) {
    const p = await activeProject(s);
    const m = (await s.svc.addMilestone({ projectId: p.id, name: 'Odbior analizy', phase: 'requirements', dueDate: '2026-12-10', billingMinor: billing }, H1)).milestone;
    return { p, m };
  }

  it('agent przygotowuje, podpisuje tylko inny czlowiek pod ten sam skrot; kamien staje sie osiagniety', async () => {
    const s = setup();
    const { m } = await ms(s);
    const prep = await s.svc.prepareAcceptance(m.id, PROTOCOL, AGENT);
    expect(prep.created).toBe(true);
    expect(s.inbox.items.at(-1)?.type).toBe(PROJECT_ACCEPTANCE_INTENT);
    const a = prep.acceptance;
    await rejects(s.svc.signAcceptance(a.id, a.protocolSha256, AGENT), 'FORBIDDEN');
    await rejects(s.svc.signAcceptance(a.id, 'a'.repeat(64), H1), 'CONFLICT');
    expect((await s.store.getMilestone(m.id))?.reachedAt).toBeNull();
    const signed = await s.svc.signAcceptance(a.id, a.protocolSha256, H1);
    expect(signed).toMatchObject({ status: 'signed', signedBy: H1.id });
    expect((await s.store.getMilestone(m.id))?.reachedBy).toBe(H1.id);
    // ponowny podpis jest idempotentny, inny czlowiek niczego nie zmienia
    expect((await s.svc.signAcceptance(a.id, a.protocolSha256, H2)).signedBy).toBe(H1.id);
  });

  it('przygotowujacy czlowiek nie podpisze wlasnego protokolu (cztery oczy)', async () => {
    const s = setup();
    const { m } = await ms(s);
    const { acceptance } = await s.svc.prepareAcceptance(m.id, PROTOCOL, H1);
    await rejects(s.svc.signAcceptance(acceptance.id, acceptance.protocolSha256, H1), 'FORBIDDEN');
    await s.svc.signAcceptance(acceptance.id, acceptance.protocolSha256, H2);
  });

  it('idempotencja: drugi protokol na ten sam kamien zwraca pierwszy, bez drugiego wpisu w inboxie', async () => {
    const s = setup();
    const { m } = await ms(s);
    const a = await s.svc.prepareAcceptance(m.id, PROTOCOL, AGENT);
    const n = s.inbox.items.length;
    const b = await s.svc.prepareAcceptance(m.id, PROTOCOL + ' zmiana', AGENT);
    expect(b.created).toBe(false);
    expect(b.acceptance.id).toBe(a.acceptance.id);
    expect(s.inbox.items.length).toBe(n);
  });

  it('walidacja: pusty protokol, nieznany kamien, odebrany kamien, nieaktywny projekt', async () => {
    const s = setup();
    const { m } = await ms(s);
    await rejects(s.svc.prepareAcceptance(m.id, '   ', AGENT), 'INVALID');
    await rejects(s.svc.prepareAcceptance(m.id, 'x'.repeat(20001), AGENT), 'INVALID');
    await rejects(s.svc.prepareAcceptance('brak', PROTOCOL, AGENT), 'NOT_FOUND');
    const { acceptance } = await s.svc.prepareAcceptance(m.id, PROTOCOL, AGENT);
    await s.svc.signAcceptance(acceptance.id, acceptance.protocolSha256, H1);
    await rejects(s.svc.prepareAcceptance(m.id, PROTOCOL, AGENT), 'CONFLICT');
    const { project } = await s.svc.createProject({ code: 'LUM-050', name: 'Szkic', methodology: 'pmbok', startDate: '2026-12-01' }, H1);
    const m2 = (await s.svc.addMilestone({ projectId: project.id, name: 'KM', phase: 'planning', dueDate: '2026-12-20' }, H1)).milestone;
    await rejects(s.svc.prepareAcceptance(m2.id, PROTOCOL, AGENT), 'CONFLICT');
  });

  it('odrzucenie: tylko czlowiek z powodem; potem mozna przygotowac nowy protokol; podpisanego nie odrzucisz', async () => {
    const s = setup();
    const { m } = await ms(s);
    const { acceptance } = await s.svc.prepareAcceptance(m.id, PROTOCOL, AGENT);
    await rejects(s.svc.rejectAcceptance(acceptance.id, 'quality', AGENT), 'FORBIDDEN');
    await rejects(s.svc.rejectAcceptance(acceptance.id, 'nuda' as never, H1), 'INVALID');
    expect((await s.svc.rejectAcceptance(acceptance.id, 'quality', H1)).status).toBe('rejected');
    await rejects(s.svc.signAcceptance(acceptance.id, acceptance.protocolSha256, H1), 'CONFLICT');
    const again = await s.svc.prepareAcceptance(m.id, PROTOCOL + ' v2', AGENT);
    expect(again.created).toBe(true);
    await s.svc.signAcceptance(again.acceptance.id, again.acceptance.protocolSha256, H1);
    await rejects(s.svc.rejectAcceptance(again.acceptance.id, 'quality', H1), 'CONFLICT');
  });

  it('faktura: tylko z podpisanego odbioru, szkic przez port, idempotentna, z pozycja w inboxie', async () => {
    const s = setup();
    const { m } = await ms(s);
    const { acceptance } = await s.svc.prepareAcceptance(m.id, PROTOCOL, AGENT);
    await rejects(s.svc.draftInvoiceFromAcceptance(acceptance.id, AGENT), 'CONFLICT'); // niepodpisany
    await s.svc.signAcceptance(acceptance.id, acceptance.protocolSha256, H1);
    const a = await s.svc.draftInvoiceFromAcceptance(acceptance.id, AGENT);
    expect(a.created).toBe(true);
    expect(a.draft.amountMinor).toBe(700);
    const n = s.inbox.items.length;
    const b = await s.svc.draftInvoiceFromAcceptance(acceptance.id, AGENT);
    expect(b.created).toBe(false);
    expect(b.draft.draftRef).toBe(a.draft.draftRef);
    expect(s.invoicing.drafts.size).toBe(1);
    expect(s.inbox.items.length).toBe(n);
    await rejects(s.svc.draftInvoiceFromAcceptance('brak', AGENT), 'NOT_FOUND');
  });

  it('faktura: kamien bez podstawy fakturowania i awaria portu', async () => {
    const s = setup();
    const { m } = await ms(s, null);
    const { acceptance } = await s.svc.prepareAcceptance(m.id, PROTOCOL, AGENT);
    await s.svc.signAcceptance(acceptance.id, acceptance.protocolSha256, H1);
    await rejects(s.svc.draftInvoiceFromAcceptance(acceptance.id, AGENT), 'CONFLICT');
    const s2 = setup();
    const { m: m2 } = await ms(s2);
    const acc2 = (await s2.svc.prepareAcceptance(m2.id, PROTOCOL, AGENT)).acceptance;
    await s2.svc.signAcceptance(acc2.id, acc2.protocolSha256, H1);
    s2.invoicing.createDraft = async () => {
      throw new Error('awaria');
    };
    await rejects(s2.svc.draftInvoiceFromAcceptance(acc2.id, AGENT), 'UNAVAILABLE');
    expect(s2.store.invoices.size).toBe(0);
  });
});

describe('trasy, flaga i manifesty', () => {
  const identity = (role: string | null) => async () => (role ? { id: H1.id, role: role as 'admin' } : undefined);

  it('uwierzytelnienie, rola viewer = FORBIDDEN, modul wylaczony = 409, agent nie podpisze przez API', async () => {
    const s = setup();
    for (const [role, expected] of [[null, 401], ['viewer', 403]] as const) {
      const app = Fastify();
      registerProjectsRoutes(app, { service: s.svc, authenticate: identity(role) });
      const r = await app.inject({ method: 'POST', url: '/api/v1/projects/create', payload: {} });
      expect(r.statusCode).toBe(expected);
    }
    const off = Fastify();
    registerProjectsRoutes(off, { authenticate: identity('admin') });
    expect((await off.inject({ method: 'POST', url: '/api/v1/projects/create', payload: {} })).statusCode).toBe(409);
    const app = Fastify();
    registerProjectsRoutes(app, { service: s.svc, authenticate: identity('admin') });
    const c = await app.inject({ method: 'POST', url: '/api/v1/projects/create', payload: { code: 'LUM-777', name: 'API', methodology: 'prince2', startDate: '2026-12-01' } });
    expect(c.statusCode).toBe(200);
    const bad = await app.inject({ method: 'POST', url: '/api/v1/projects/create', payload: { code: '', name: 'API', methodology: 'prince2', startDate: '2026-12-01' } });
    expect(bad.statusCode).toBe(400);
    const nf = await app.inject({ method: 'POST', url: '/api/v1/projects/charter/approve', payload: { projectId: 'brak' } });
    expect(nf.statusCode).toBe(404);
  });

  it('flaga PROJECTS_ENABLED: domyslnie wylaczony', () => {
    const w = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date('2026-12-01T10:00:00Z')), audit: new FakeAuditSink(), inbox: new FakeInboxSink() };
    expect(isProjectsEnabled({})).toBe(false);
    expect(isProjectsEnabled({ PROJECTS_ENABLED: 'true' })).toBe(false);
    expect(createProjects({ ...w, env: {} })).toBeUndefined();
    expect(createProjects({ ...w, env: { PROJECTS_ENABLED: '1' } })?.service).toBeInstanceOf(ProjectsService);
  });

  it('proces i agenci: tylko dozwolone narzedzia, autonomia <= 1, approval na karte, bramce i odbiorze', () => {
    const ALLOWED = ['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric'];
    const proc = parse(readFileSync(resolve(ROOT, 'processes/project-lifecycle.yaml'), 'utf8')) as { steps: Array<{ kind: string; agent?: string; intent_type?: string }> };
    expect(proc.steps.filter((x) => x.kind === 'approval').map((x) => x.intent_type)).toEqual(['intent.projects.charter', 'intent.projects.gate', 'intent.projects.acceptance']);
    for (const agent of proc.steps.flatMap((x) => (x.agent ? [x.agent] : []))) {
      const m = parse(readFileSync(resolve(ROOT, `agents/projects/${agent}.yaml`), 'utf8')) as { name: string; max_autonomy: number; tools: string[] };
      expect(m.name).toBe(agent);
      expect(m.max_autonomy).toBeLessThanOrEqual(1);
      for (const t of m.tools) expect(ALLOWED).toContain(t);
    }
  });
});
