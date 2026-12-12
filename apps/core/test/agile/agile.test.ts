import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakeProjectDirectory } from '../../src/table-kit/table.js';
import { FakeNotify } from '../../src/agile/ports.js';
import { AgileService, burndown, type AgileActor } from '../../src/agile/service.js';
import { InMemoryAgileStore } from '../../src/agile/store.js';
import { createAgile, isAgileEnabled } from '../../src/agile/wire.js';
import { AGILE_RETRO_ACTION_INTENT, AGILE_SPRINT_CLOSE_INTENT } from '../../src/agile/types.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN: AgileActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: AgileActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000004931' };
const PROJECT = '00000000-0000-4000-8000-0000000000b1';
const NAME = 'Sprint 12 Lumera Portal';

function setup() {
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const store = new InMemoryAgileStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const notify = new FakeNotify();
  const projects = new FakeProjectDirectory();
  projects.add({ id: PROJECT, title: 'Wdrozenie Lumera Portal' });
  let n = 0;
  const svc = new AgileService({ clock, store, projects, notify, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, notify, svc };
}
type S = ReturnType<typeof setup>;
const item = (s: S, title: string, points = 5, priority?: number) => s.svc.addItem({ projectId: PROJECT, title, description: 'Opis pozycji Lumera', points, priority }, AGENT);
const sprint = (s: S, name = NAME) => s.svc.createSprint({ projectId: PROJECT, name, goal: 'Dostarczyc panel klienta', startOn: '2026-12-01', endOn: '2026-12-05' }, HUMAN);

describe('AGILE: backlog', () => {
  it('pozycja, reprioritize i kolejnosc backlogu', async () => {
    const s = setup();
    const a = (await item(s, 'Logowanie SSO', 8, 20)).item;
    await item(s, 'Raport miesieczny', 3, 10);
    expect((await s.svc.listBacklog(PROJECT)).map((x) => x.title)).toEqual(['Raport miesieczny', 'Logowanie SSO']);
    await s.svc.reprioritize(a.id, 1, AGENT);
    expect((await s.svc.listBacklog(PROJECT))[0]?.title).toBe('Logowanie SSO');
  });
  it('idempotencja po (projekt, tytul) i walidacja skrajna', async () => {
    const s = setup();
    await item(s, 'Logowanie SSO');
    expect((await item(s, 'Logowanie SSO')).created).toBe(false);
    expect(s.store.items.rows.size).toBe(1);
    for (const p of [0, 4, 6, 22, 1.5, -1]) await expect(item(s, `p${String(p)}`, p)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(item(s, '   ')).rejects.toMatchObject({ code: 'INVALID' });
    await expect(item(s, 'x', 5, 0)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(item(s, 'x', 5, 100001)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addItem({ projectId: 'brak', title: 'x', description: 'y', points: 1 }, HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(s.svc.reprioritize('brak', 1, HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('AGILE: sprinty', () => {
  it('walidacja dat: format, start < koniec, nieistniejaca data', async () => {
    const s = setup();
    const mk = (startOn: string, endOn: string) => s.svc.createSprint({ projectId: PROJECT, name: 'S', goal: 'G', startOn, endOn }, HUMAN);
    await expect(mk('2026-12-05', '2026-12-01')).rejects.toMatchObject({ code: 'INVALID' });
    await expect(mk('2026-12-01', '2026-12-01')).rejects.toMatchObject({ code: 'INVALID' });
    await expect(mk('2026-02-30', '2026-03-05')).rejects.toMatchObject({ code: 'INVALID' });
    await expect(mk('01.12.2026', '2026-12-05')).rejects.toMatchObject({ code: 'INVALID' });
    expect((await sprint(s)).created).toBe(true);
    expect((await sprint(s)).created).toBe(false);
    expect(s.store.sprints.rows.size).toBe(1);
  });
  it('happy path: przypisanie, start, ukonczenie, velocity, zamkniecie, powrot nieukonczonych', async () => {
    const s = setup();
    const a = (await item(s, 'A', 8)).item;
    const b = (await item(s, 'B', 5)).item;
    const c = (await item(s, 'C', 3)).item;
    const sp = (await sprint(s)).sprint;
    await s.svc.assignItem(sp.id, a.id, AGENT);
    await s.svc.assignItem(sp.id, b.id, AGENT);
    expect((await s.svc.assignItem(sp.id, b.id, AGENT)).status).toBe('in_sprint');
    await expect(s.svc.markDone(a.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.startSprint(sp.id, HUMAN);
    await expect(s.svc.assignItem(sp.id, c.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.markDone(a.id, HUMAN);
    expect((await s.svc.markDone(a.id, HUMAN)).doneOn).toBe('2026-12-01');
    expect(await s.svc.velocity(sp.id)).toEqual({ sprintId: sp.id, velocity: 8, doneItems: 1, totalItems: 2 });
    await s.svc.closeSprint(sp.id, HUMAN);
    expect((await s.store.items.get(b.id))?.status).toBe('backlog');
    expect((await s.store.items.get(b.id))?.sprintId).toBeNull();
    expect((await s.store.items.get(a.id))?.status).toBe('done');
    expect(s.notify.sent.size).toBe(2);
    expect((await s.svc.velocity(sp.id)).velocity).toBe(8);
  });
  it('start i zamkniecie sprintu tylko czlowiek, agent proponuje przez inbox', async () => {
    const s = setup();
    const a = (await item(s, 'A')).item;
    const sp = (await sprint(s)).sprint;
    await s.svc.assignItem(sp.id, a.id, AGENT);
    await expect(s.svc.startSprint(sp.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.startSprint(sp.id, { kind: 'system', id: 'cron' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await s.svc.startSprint(sp.id, HUMAN);
    await expect(s.svc.closeSprint(sp.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const prop = await s.svc.proposeSprintClose(sp.id, AGENT);
    expect(prop).toEqual({ proposed: true, open: 1, donePoints: 0 });
    expect(s.inbox.items[0]).toMatchObject({ type: AGILE_SPRINT_CLOSE_INTENT });
    expect((await s.store.sprints.get(sp.id))?.status).toBe('active');
    await s.svc.closeSprint(sp.id, HUMAN);
    await expect(s.svc.startSprint(sp.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(s.audit.entries.length).toBeGreaterThan(0);
  });
  it('start wymaga pozycji i nie dopuszcza drugiego aktywnego sprintu', async () => {
    const s = setup();
    const sp1 = (await sprint(s)).sprint;
    await expect(s.svc.startSprint(sp1.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    const a = (await item(s, 'A')).item;
    const b = (await item(s, 'B')).item;
    const sp2 = (await sprint(s, 'Sprint 13 Lumera Portal')).sprint;
    await s.svc.assignItem(sp1.id, a.id, HUMAN);
    await s.svc.assignItem(sp2.id, b.id, HUMAN);
    await s.svc.startSprint(sp1.id, HUMAN);
    await expect(s.svc.startSprint(sp2.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('AGILE: burndown', () => {
  it('czysta funkcja: ideal liniowy, remaining spada po ukonczeniach', () => {
    const pts = burndown(10, '2026-12-01', '2026-12-05', [{ on: '2026-12-02', points: 4 }, { on: '2026-12-04', points: 6 }]);
    expect(pts.map((p) => p.date)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
    expect(pts.map((p) => p.ideal)).toEqual([10, 7.5, 5, 2.5, 0]);
    expect(pts.map((p) => p.remaining)).toEqual([10, 6, 6, 0, 0]);
  });
  it('przejscie przez granice miesiaca i roku, puste dane, bledne wejscie', () => {
    expect(burndown(0, '2026-12-30', '2027-01-02', []).map((p) => p.date)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(burndown(3, '2028-02-28', '2028-03-01', []).map((p) => p.date)).toEqual(['2028-02-28', '2028-02-29', '2028-03-01']);
    expect(() => burndown(5, '2026-12-05', '2026-12-01', [])).toThrow();
    expect(() => burndown(-1, '2026-12-01', '2026-12-05', [])).toThrow();
  });
  it('serwis liczy burndown z pozycji sprintu', async () => {
    const s = setup();
    const a = (await item(s, 'A', 8)).item;
    const b = (await item(s, 'B', 2)).item;
    const sp = (await sprint(s)).sprint;
    await s.svc.assignItem(sp.id, a.id, HUMAN);
    await s.svc.assignItem(sp.id, b.id, HUMAN);
    await s.svc.startSprint(sp.id, HUMAN);
    await s.svc.markDone(a.id, HUMAN);
    const pts = await s.svc.burndown(sp.id);
    expect(pts[0]).toEqual({ date: '2026-12-01', ideal: 10, remaining: 2 });
    expect(pts[4]).toEqual({ date: '2026-12-05', ideal: 0, remaining: 2 });
  });
});

describe('AGILE: retro', () => {
  async function closedSprint(s: S) {
    const a = (await item(s, 'A')).item;
    const sp = (await sprint(s)).sprint;
    await s.svc.assignItem(sp.id, a.id, HUMAN);
    await s.svc.startSprint(sp.id, HUMAN);
    return sp;
  }
  it('retro dopiero po zamknieciu sprintu, idempotentna', async () => {
    const s = setup();
    const sp = await closedSprint(s);
    await expect(s.svc.openRetro(sp.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.closeSprint(sp.id, HUMAN);
    const r1 = await s.svc.openRetro(sp.id, HUMAN);
    expect(r1.created).toBe(true);
    expect((await s.svc.openRetro(sp.id, HUMAN)).created).toBe(false);
  });
  it('akcje tylko proponowane, zatwierdza czlowiek; zamkniecie wymaga rozstrzygniecia', async () => {
    const s = setup();
    const sp = await closedSprint(s);
    await s.svc.closeSprint(sp.id, HUMAN);
    const { retro } = await s.svc.openRetro(sp.id, HUMAN);
    await expect(s.svc.closeRetro(retro.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    const ww = await s.svc.addRetroItem(retro.id, 'went_well', 'Dobra wspolpraca', AGENT);
    expect(ww.item.status).toBe('recorded');
    expect((await s.svc.addRetroItem(retro.id, 'went_well', 'Dobra wspolpraca', AGENT)).created).toBe(false);
    const act = (await s.svc.addRetroItem(retro.id, 'action', 'Codzienny przeglad PR', AGENT)).item;
    expect(act.status).toBe('proposed');
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ type: AGILE_RETRO_ACTION_INTENT });
    await expect(s.svc.decideAction(act.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.decideAction(ww.item.id, true, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.closeRetro(retro.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.closeRetro(retro.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.decideAction(act.id, true, HUMAN)).status).toBe('approved');
    await expect(s.svc.decideAction(act.id, false, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.closeRetro(retro.id, HUMAN);
    await expect(s.svc.addRetroItem(retro.id, 'improve', 'Cos', HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.addRetroItem(retro.id, 'bogus' as never, 'Cos', HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
  });
  it('retro bez wpisow nie zamyka sie', async () => {
    const s = setup();
    const sp = await closedSprint(s);
    await s.svc.closeSprint(sp.id, HUMAN);
    const { retro } = await s.svc.openRetro(sp.id, HUMAN);
    await expect(s.svc.closeRetro(retro.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.closeRetro('brak', HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('AGILE: wire i definicje', () => {
  it('modul wylaczony domyslnie', () => {
    expect(isAgileEnabled({})).toBe(false);
    expect(isAgileEnabled({ AGILE_ENABLED: '0' })).toBe(false);
    expect(isAgileEnabled({ AGILE_ENABLED: '1' })).toBe(true);
    const s = setup();
    const w = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date(0)), inbox: s.inbox, audit: s.audit, projects: new FakeProjectDirectory() };
    expect(createAgile({ ...w, env: {} })).toBeUndefined();
    expect(createAgile({ ...w, env: { AGILE_ENABLED: '1' } })?.service).toBeInstanceOf(AgileService);
  });
  it('procesy koncza sie zatwierdzeniem czlowieka, agenci max_autonomy 1 bez platnosci', () => {
    for (const f of ['agile-sprint-close', 'agile-retro']) {
      const proc = parse(readFileSync(resolve(ROOT, `processes/${f}.yaml`), 'utf8')) as { id: string; trigger: { event_type: string }; steps: { kind: string; intent_type?: string }[] };
      const last = proc.steps[proc.steps.length - 1];
      expect(last?.kind).toBe('approval');
      expect(last?.intent_type).toMatch(/^intent\.agile\./);
      expect(proc.trigger.event_type).toMatch(/^evt\.agile\./);
    }
    for (const f of ['sprint-planner', 'retro-facilitator']) {
      const a = parse(readFileSync(resolve(ROOT, `agents/agile/${f}.yaml`), 'utf8')) as { max_autonomy: number; tools: string[] };
      expect(a.max_autonomy).toBeLessThanOrEqual(1);
      expect(a.tools).not.toContain('execute_payment');
    }
  });
});
