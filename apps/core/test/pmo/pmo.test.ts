import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakeProjectDirectory } from '../../src/table-kit/table.js';
import { FakeKb } from '../../src/pmo/ports.js';
import { PmoService, type PmoActor } from '../../src/pmo/service.js';
import { InMemoryPmoStore } from '../../src/pmo/store.js';
import { createPmo, isPmoEnabled } from '../../src/pmo/wire.js';
import { PMO_CHANGE_INTENT, PMO_LESSON_INTENT, engagementStrategy, riskLevel } from '../../src/pmo/types.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN: PmoActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: PmoActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000004901' };
const PROJECT = '00000000-0000-4000-8000-0000000000b1';
const PERSON = '11111111-1111-4111-8111-111111111111';

function setup() {
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const store = new InMemoryPmoStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const kb = new FakeKb();
  const projects = new FakeProjectDirectory();
  projects.add({ id: PROJECT, title: 'Wdrozenie Lumera Portal' });
  let n = 0;
  const svc = new PmoService({ clock, store, projects, kb, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, kb, svc };
}
const risk = (s: ReturnType<typeof setup>, title = 'Opoznienie dostawcy') => s.svc.registerRisk({ projectId: PROJECT, title, category: 'schedule', probability: 4, impact: 5 }, AGENT);

describe('PMO: ryzyka', () => {
  it('ocena = prawdopodobienstwo x wplyw, poziom i mapa', async () => {
    const s = setup();
    const { risk: r } = await risk(s);
    expect(r.score).toBe(20);
    expect(riskLevel(20)).toBe('high');
    expect(riskLevel(1)).toBe('low');
    await s.svc.registerRisk({ projectId: PROJECT, title: 'Drobna zmiana', category: 'scope', probability: 1, impact: 2 }, HUMAN);
    const sum = await s.svc.riskSummary(PROJECT);
    expect(sum.counts).toEqual({ low: 1, medium: 0, high: 1 });
    expect(sum.top[0]?.title).toBe('Opoznienie dostawcy');
  });
  it('dublowany wpis jest idempotentny, skrajne i bledne wejscie odrzucone', async () => {
    const s = setup();
    await risk(s);
    expect((await risk(s)).created).toBe(false);
    expect(s.store.risks.rows.size).toBe(1);
    await expect(s.svc.registerRisk({ projectId: PROJECT, title: '   ', category: 'scope', probability: 1, impact: 1 }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.registerRisk({ projectId: PROJECT, title: 'x', category: 'scope', probability: 0, impact: 1 }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.registerRisk({ projectId: PROJECT, title: 'x', category: 'scope', probability: 1, impact: 6 }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.registerRisk({ projectId: PROJECT, title: 'x', category: 'bogus' as never, probability: 1, impact: 1 }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.registerRisk({ projectId: 'brak', title: 'x', category: 'scope', probability: 1, impact: 1 }, HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('akceptacja i zamkniecie ryzyka tylko czlowiek; po akceptacji brak zmian', async () => {
    const s = setup();
    const { risk: r } = await risk(s);
    await expect(s.svc.acceptRisk(r.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.closeRisk(r.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.setMitigation(r.id, 'Drugi dostawca', AGENT)).status).toBe('mitigating');
    expect((await s.svc.acceptRisk(r.id, HUMAN)).decidedBy).toBe(HUMAN.id);
    await expect(s.svc.reassessRisk(r.id, 1, 1, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.closeRisk(r.id, HUMAN);
    await expect(s.svc.closeRisk(r.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('PMO: interesariusze i plan komunikacji', () => {
  it('macierz wplyw/zainteresowanie, idempotentny szkic planu, zatwierdza tylko czlowiek', async () => {
    const s = setup();
    expect(engagementStrategy(5, 5)).toBe('manage_closely');
    expect(engagementStrategy(5, 1)).toBe('keep_satisfied');
    expect(engagementStrategy(1, 5)).toBe('keep_informed');
    expect(engagementStrategy(1, 1)).toBe('monitor');
    const a = await s.svc.addStakeholder({ projectId: PROJECT, personRef: PERSON, role: 'sponsor', influence: 5, interest: 5 }, HUMAN);
    expect((await s.svc.addStakeholder({ projectId: PROJECT, personRef: PERSON, role: 'sponsor', influence: 5, interest: 5 }, HUMAN)).created).toBe(false);
    await expect(s.svc.addStakeholder({ projectId: PROJECT, personRef: '', role: 'team', influence: 1, interest: 1 }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    const plan = await s.svc.draftCommPlan(PROJECT, AGENT);
    expect(plan.created).toBe(1);
    expect(plan.items[0]).toMatchObject({ channel: 'meeting', cadence: 'weekly', status: 'draft' });
    expect((await s.svc.draftCommPlan(PROJECT, AGENT)).created).toBe(0);
    const item = plan.items[0]!;
    await expect(s.svc.approveCommItem(item.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.approveCommItem(item.id, HUMAN)).status).toBe('approved');
    expect((await s.svc.approveCommItem(item.id, HUMAN)).approvedBy).toBe(HUMAN.id);
    expect(a.stakeholder.personRef).toBe(PERSON);
  });
  it('RODO: usuniecie osoby kasuje interesariusza, plan i zeruje wlasciciela ryzyka', async () => {
    const s = setup();
    await s.svc.addStakeholder({ projectId: PROJECT, personRef: PERSON, role: 'team', influence: 2, interest: 2 }, HUMAN);
    await s.svc.draftCommPlan(PROJECT, AGENT);
    await s.svc.registerRisk({ projectId: PROJECT, title: 'R', category: 'quality', probability: 2, impact: 2, ownerRef: PERSON }, HUMAN);
    await expect(s.svc.eraseSubject(PERSON, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await s.svc.eraseSubject(PERSON, HUMAN)).toEqual({ stakeholders: 1, commItems: 1, risksCleared: 1 });
    expect(s.store.stakeholders.rows.size).toBe(0);
    expect([...s.store.risks.rows.values()][0]?.ownerRef).toBeNull();
    expect(JSON.stringify(s.audit.entries)).not.toContain(PERSON);
  });
});

describe('PMO: change requests', () => {
  const impact = { schedule: 'low', scope: 'high', budget: 'medium', risk: 'none' } as const;
  it('analiza agenta kieruje do inboxu, decyzja dopiero po analizie i tylko czlowiek', async () => {
    const s = setup();
    const { change } = await s.svc.submitChange({ projectId: PROJECT, title: 'Dodatkowy modul', description: 'Rozszerzenie zakresu o modul raportow' }, HUMAN);
    await expect(s.svc.decideChange(change.id, true, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    const an = await s.svc.analyzeChange(change.id, impact, 'Zmiana zakresu wydluza prace', AGENT);
    expect(an).toMatchObject({ status: 'analyzed', impactOverall: 'high', analyzedBy: AGENT.id });
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ type: PMO_CHANGE_INTENT, requiresContentPreview: true });
    await expect(s.svc.decideChange(change.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.analyzeChange(change.id, impact, 'drugi raz', AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await s.svc.decideChange(change.id, true, HUMAN)).status).toBe('approved');
    await expect(s.svc.decideChange(change.id, false, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('duplikat i bledne wejscie', async () => {
    const s = setup();
    const input = { projectId: PROJECT, title: 'Zmiana', description: 'Opis' };
    await s.svc.submitChange(input, HUMAN);
    expect((await s.svc.submitChange(input, HUMAN)).created).toBe(false);
    await expect(s.svc.submitChange({ ...input, title: '' }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.submitChange({ ...input, title: 'x'.repeat(201) }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    const c = [...s.store.changes.rows.values()][0]!;
    await expect(s.svc.analyzeChange(c.id, { ...impact, risk: 'huge' as never }, 'a', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.analyzeChange('brak', impact, 'a', AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('PMO: retrospektywa i lekcje', () => {
  async function retro(s: ReturnType<typeof setup>) {
    const { retro: r } = await s.svc.openRetro(PROJECT, '2026-12-05', HUMAN);
    await s.svc.addRetroItem(r.id, 'improve', 'Wczesniejsze testy odbiorcze', AGENT);
    return r;
  }
  it('retro: data poprawna, wpisy idempotentne, zamkniecie tylko czlowiek i nie puste', async () => {
    const s = setup();
    await expect(s.svc.openRetro(PROJECT, '2026-02-30', HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    const { retro: r } = await s.svc.openRetro(PROJECT, '2026-12-05', HUMAN);
    expect((await s.svc.openRetro(PROJECT, '2026-12-05', HUMAN)).created).toBe(false);
    await expect(s.svc.closeRetro(r.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.addRetroItem(r.id, 'went_well', 'Dobra komunikacja', AGENT);
    expect((await s.svc.addRetroItem(r.id, 'went_well', 'Dobra komunikacja', AGENT)).created).toBe(false);
    await expect(s.svc.closeRetro(r.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await s.svc.closeRetro(r.id, HUMAN);
    await expect(s.svc.addRetroItem(r.id, 'action', 'x', AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('lekcja: szkic nie trafia do kb, publikacja po zatwierdzeniu czlowieka i idempotentna', async () => {
    const s = setup();
    const r = await retro(s);
    const { lesson } = await s.svc.proposeLesson(r.id, 'Testy odbiorcze wczesniej', 'Planuj testy odbiorcze od poczatku projektu.', AGENT);
    expect(s.inbox.items[0]).toMatchObject({ type: PMO_LESSON_INTENT });
    expect((await s.svc.proposeLesson(r.id, 'Testy odbiorcze wczesniej', 'inna tresc', AGENT)).created).toBe(false);
    await expect(s.svc.publishLesson(lesson.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.decideLesson(lesson.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(s.kb.published.size).toBe(0);
    await s.svc.decideLesson(lesson.id, true, HUMAN);
    const p1 = await s.svc.publishLesson(lesson.id, AGENT);
    const p2 = await s.svc.publishLesson(lesson.id, AGENT);
    expect(p1.status).toBe('published');
    expect(p2.kbRef).toBe(p1.kbRef);
    expect(s.kb.published.size).toBe(1);
  });
  it('odrzucona lekcja nie wychodzi do kb', async () => {
    const s = setup();
    const r = await retro(s);
    const { lesson } = await s.svc.proposeLesson(r.id, 'L', 'T', AGENT);
    await s.svc.decideLesson(lesson.id, false, HUMAN);
    await expect(s.svc.publishLesson(lesson.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.decideLesson(lesson.id, true, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(s.kb.published.size).toBe(0);
  });
});

describe('PMO: wire i definicje', () => {
  it('modul wylaczony domyslnie', () => {
    expect(isPmoEnabled({})).toBe(false);
    expect(isPmoEnabled({ PMO_ENABLED: '1' })).toBe(true);
    const s = setup();
    expect(createPmo({ db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date(0)), env: {}, inbox: s.inbox, audit: s.audit, projects: new FakeProjectDirectory() })).toBeUndefined();
  });
  it('procesy koncza sie zatwierdzeniem czlowieka, agenci max_autonomy 1 bez platnosci', () => {
    for (const f of ['pmo-change-request', 'pmo-retrospective']) {
      const proc = parse(readFileSync(resolve(ROOT, `processes/${f}.yaml`), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
      const last = proc.steps[proc.steps.length - 1];
      expect(last?.kind).toBe('approval');
      expect(last?.intent_type).toMatch(/^intent\.pmo\./);
    }
    for (const f of ['change-analyst', 'retro-facilitator']) {
      const a = parse(readFileSync(resolve(ROOT, `agents/pmo/${f}.yaml`), 'utf8')) as { max_autonomy: number; tools: string[] };
      expect(a.max_autonomy).toBeLessThanOrEqual(1);
      expect(a.tools).not.toContain('execute_payment');
    }
  });
});
