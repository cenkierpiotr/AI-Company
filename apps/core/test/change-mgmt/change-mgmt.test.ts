import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakeChangeNoticeSink } from '../../src/change-mgmt/ports.js';
import { registerChangeMgmtRoutes } from '../../src/change-mgmt/routes.js';
import { ChangeMgmtService, type ChangeMgmtActor, type GroupInput } from '../../src/change-mgmt/service.js';
import { InMemoryChangeMgmtStore } from '../../src/change-mgmt/store.js';
import { CHANGE_APPROVAL_INTENT, adoptionTrend, summarizeImpact } from '../../src/change-mgmt/types.js';
import { createChangeMgmt, isChangeMgmtEnabled } from '../../src/change-mgmt/wire.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN: ChangeMgmtActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: ChangeMgmtActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000004934' };
const SPONSOR = '11111111-1111-4111-8111-111111111111';

function setup() {
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const store = new InMemoryChangeMgmtStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const notices = new FakeChangeNoticeSink();
  let n = 0;
  const svc = new ChangeMgmtService({ clock, store, notices, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { svc, store, inbox, audit, notices };
}
const GROUPS: GroupInput[] = [
  { groupName: 'Sprzedaz Lumera', headcount: 40, impactLevel: 'high', readiness: 2 },
  { groupName: 'Finanse Lumera', headcount: 10, impactLevel: 'low', readiness: 5 },
];
const propose = (s: ReturnType<typeof setup>) => s.svc.proposeInitiative({ title: 'Nowy CRM Lumera', description: 'Przejscie na wspolny CRM.', sponsorRef: SPONSOR, goLiveOn: '2027-02-01' }, HUMAN);
async function approved(s: ReturnType<typeof setup>) {
  const { initiative } = await propose(s);
  await s.svc.assessImpact(initiative.id, GROUPS, AGENT);
  await s.svc.approveInitiative(initiative.id, HUMAN);
  return initiative.id;
}

describe('change-mgmt: wynik zbiorczy (czyste funkcje)', () => {
  it('wazony wplyw i ryzyko adopcji', () => {
    const r = summarizeImpact(GROUPS);
    expect(r.headcount).toBe(50);
    expect(r.weightedImpact).toBe(2.6);
    expect(r.adoptionRisk).toBe('high');
    expect(summarizeImpact([])).toMatchObject({ weightedImpact: 0, adoptionRiskScore: 0, adoptionRisk: 'low' });
    expect(summarizeImpact([{ headcount: 0, impactLevel: 'high', readiness: 1 }]).adoptionRisk).toBe('low');
    expect(summarizeImpact([{ headcount: 5, impactLevel: 'high', readiness: 5 }]).adoptionRiskScore).toBe(0);
    expect(summarizeImpact([{ headcount: 5, impactLevel: 'high', readiness: 1 }]).adoptionRiskScore).toBe(100);
  });
  it('trend adopcji', () => {
    const t = adoptionTrend([
      { groupName: 'A', measuredOn: '2027-03-01', adoptionPct: 60 },
      { groupName: 'A', measuredOn: '2027-02-01', adoptionPct: 20 },
      { groupName: 'B', measuredOn: '2027-02-01', adoptionPct: 50 },
    ]);
    expect(t[0]).toMatchObject({ groupName: 'A', latestPct: 60, delta: 40, direction: 'up' });
    expect(t[1]).toMatchObject({ direction: 'flat' });
    expect(adoptionTrend([])).toEqual([]);
  });
});

describe('change-mgmt: inicjatywy i ocena', () => {
  it('happy path: propozycja, ocena agenta, zatwierdzenie czlowieka, rollout, zamkniecie', async () => {
    const s = setup();
    const { initiative, created } = await propose(s);
    expect(created).toBe(true);
    const a = await s.svc.assessImpact(initiative.id, GROUPS, AGENT);
    expect(a.initiative.status).toBe('assessed');
    expect(a.summary.weightedImpact).toBe(2.6);
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ type: CHANGE_APPROVAL_INTENT });
    expect((await s.svc.approveInitiative(initiative.id, HUMAN)).approvedBy).toBe(HUMAN.id);
    expect((await s.svc.markRolledOut(initiative.id, HUMAN)).status).toBe('rolled_out');
    expect((await s.svc.closeInitiative(initiative.id, HUMAN)).status).toBe('closed');
    expect(s.audit.entries.length).toBeGreaterThan(3);
  });
  it('idempotencja: duplikat inicjatywy i oceny, jeden wpis w inbox', async () => {
    const s = setup();
    await propose(s);
    expect((await propose(s)).created).toBe(false);
    const id = [...s.store.initiatives.rows.keys()][0] as string;
    await s.svc.assessImpact(id, GROUPS, AGENT);
    const again = await s.svc.assessImpact(id, GROUPS, AGENT);
    expect(again.created).toBe(0);
    expect(s.store.groups.rows.size).toBe(2);
    expect(s.inbox.items).toHaveLength(1);
  });
  it('skrajne i bledne wejscie', async () => {
    const s = setup();
    const base = { title: 'T', description: 'D', sponsorRef: SPONSOR, goLiveOn: '2027-02-01' };
    await expect(s.svc.proposeInitiative({ ...base, title: '  ' }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.proposeInitiative({ ...base, title: 'x'.repeat(201) }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.proposeInitiative({ ...base, sponsorRef: 'jan.kowalski' }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.proposeInitiative({ ...base, goLiveOn: '2027-02-30' }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    const { initiative } = await s.svc.proposeInitiative(base, HUMAN);
    const g = GROUPS[0] as GroupInput;
    await expect(s.svc.assessImpact(initiative.id, [], AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.assessImpact(initiative.id, [{ ...g, readiness: 0 }], AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.assessImpact(initiative.id, [{ ...g, readiness: 6 }], AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.assessImpact(initiative.id, [{ ...g, headcount: -1 }], AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.assessImpact(initiative.id, [{ ...g, impactLevel: 'extreme' as never }], AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.assessImpact('brak', GROUPS, AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(s.store.groups.rows.size).toBe(0);
    expect((await s.svc.assessImpact(initiative.id, [{ ...g, headcount: 0 }], AGENT)).summary.adoptionRisk).toBe('low');
  });
  it('zatwierdzenie, rollout i zamkniecie tylko czlowiek, w kolejnosci', async () => {
    const s = setup();
    const { initiative } = await propose(s);
    await expect(s.svc.approveInitiative(initiative.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.assessImpact(initiative.id, GROUPS, AGENT);
    await expect(s.svc.approveInitiative(initiative.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.approveInitiative(initiative.id, { kind: 'system', id: 'cron' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await s.svc.approveInitiative(initiative.id, HUMAN);
    await expect(s.svc.markRolledOut(initiative.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.closeInitiative(initiative.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.assessImpact(initiative.id, GROUPS, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('change-mgmt: komunikacja i adopcja', () => {
  const draft = (s: ReturnType<typeof setup>, id: string, dueOn = '2027-01-15') => s.svc.draftCommItem(id, { groupName: 'Sprzedaz Lumera', message: 'Od lutego pracujemy w nowym CRM.', channel: 'email', dueOn }, AGENT);
  it('wysylka tylko po zatwierdzeniu pozycji i inicjatywy, idempotentna', async () => {
    const s = setup();
    const { initiative } = await propose(s);
    await s.svc.assessImpact(initiative.id, GROUPS, AGENT);
    const { item } = await draft(s, initiative.id);
    expect(item.status).toBe('draft');
    await expect(s.svc.sendCommItem(item.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.approveCommItem(item.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await s.svc.approveCommItem(item.id, HUMAN);
    await expect(s.svc.sendCommItem(item.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(s.notices.sent.size).toBe(0);
    await s.svc.approveInitiative(initiative.id, HUMAN);
    const sent = await s.svc.sendCommItem(item.id, AGENT);
    expect(sent.status).toBe('sent');
    expect((await s.svc.sendCommItem(item.id, AGENT)).sentAt).toBe(sent.sentAt);
    expect(s.notices.sent.size).toBe(1);
  });
  it('sink jest idempotentny po itemId', async () => {
    const sink = new FakeChangeNoticeSink();
    const n = { itemId: 'i1', initiativeId: 'x', groupName: 'g', channel: 'chat' as const, message: 'm', dueOn: '2027-01-01' };
    expect((await sink.send(n)).duplicate).toBe(false);
    expect((await sink.send(n)).duplicate).toBe(true);
    expect(sink.sent.size).toBe(1);
  });
  it('szkic: idempotencja i walidacja', async () => {
    const s = setup();
    const { initiative } = await propose(s);
    await s.svc.assessImpact(initiative.id, GROUPS, AGENT);
    await draft(s, initiative.id);
    expect((await draft(s, initiative.id)).created).toBe(false);
    expect(s.store.comms.rows.size).toBe(1);
    const ok = { groupName: 'Sprzedaz Lumera', message: 'm', channel: 'email' as const, dueOn: '2027-01-15' };
    await expect(s.svc.draftCommItem(initiative.id, { ...ok, channel: 'sms' as never }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.draftCommItem(initiative.id, { ...ok, dueOn: '15-01-2027' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.draftCommItem(initiative.id, { ...ok, message: ' ' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.draftCommItem(initiative.id, { ...ok, groupName: 'Nieznana' }, AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('adopcja: pomiary, idempotencja, zakres 0-100, trend', async () => {
    const s = setup();
    const id = await approved(s);
    const g = 'Sprzedaz Lumera';
    await expect(s.svc.recordAdoption(id, { groupName: g, measuredOn: '2027-02-01', adoptionPct: 101 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordAdoption(id, { groupName: g, measuredOn: '2027-02-01', adoptionPct: -1 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordAdoption(id, { groupName: g, measuredOn: 'jutro', adoptionPct: 5 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await s.svc.recordAdoption(id, { groupName: g, measuredOn: '2027-02-01', adoptionPct: 0 }, AGENT);
    await s.svc.recordAdoption(id, { groupName: g, measuredOn: '2027-03-01', adoptionPct: 70 }, AGENT);
    expect((await s.svc.recordAdoption(id, { groupName: g, measuredOn: '2027-03-01', adoptionPct: 70 }, AGENT)).created).toBe(false);
    const t = await s.svc.adoptionTrend(id);
    expect(t.groups[0]).toMatchObject({ latestPct: 70, delta: 70, direction: 'up' });
    expect(t.overallLatestPct).toBe(70);
  });
  it('adopcja przed zatwierdzeniem odrzucona', async () => {
    const s = setup();
    const { initiative } = await propose(s);
    await expect(s.svc.recordAdoption(initiative.id, { groupName: 'x', measuredOn: '2027-02-01', adoptionPct: 5 }, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('change-mgmt: wire, trasy i definicje', () => {
  it('modul wylaczony domyslnie', () => {
    expect(isChangeMgmtEnabled({})).toBe(false);
    expect(isChangeMgmtEnabled({ CHANGE_MGMT_ENABLED: '1' })).toBe(true);
    const s = setup();
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date(0)), inbox: s.inbox, audit: s.audit };
    expect(createChangeMgmt({ ...base, env: {} })).toBeUndefined();
    expect(createChangeMgmt({ ...base, env: { CHANGE_MGMT_ENABLED: '1' } })?.service).toBeInstanceOf(ChangeMgmtService);
  });
  it('trasy: 409 gdy modul wylaczony, 403 dla viewera, dzialaja dla approvera', async () => {
    const off = Fastify();
    registerChangeMgmtRoutes(off, { authenticate: async () => ({ id: HUMAN.id, role: 'admin' }) });
    expect((await off.inject({ method: 'POST', url: '/api/v1/change-mgmt/initiatives', payload: {} })).statusCode).toBe(409);
    const viewer = Fastify();
    registerChangeMgmtRoutes(viewer, { authenticate: async () => ({ id: HUMAN.id, role: 'viewer' }) });
    expect((await viewer.inject({ method: 'POST', url: '/api/v1/change-mgmt/initiatives', payload: {} })).statusCode).toBe(403);
    const s = setup();
    const on = Fastify();
    registerChangeMgmtRoutes(on, { service: s.svc, authenticate: async () => ({ id: HUMAN.id, role: 'approver' }) });
    const r = await on.inject({ method: 'POST', url: '/api/v1/change-mgmt/initiatives', payload: { title: 'T', description: 'D', sponsorRef: SPONSOR, goLiveOn: '2027-02-01' } });
    expect(r.statusCode).toBe(200);
    expect((await on.inject({ method: 'POST', url: '/api/v1/change-mgmt/initiatives', payload: { title: '' } })).statusCode).toBe(400);
    expect((await on.inject({ method: 'GET', url: '/api/v1/change-mgmt/initiatives' })).statusCode).toBe(200);
  });
  it('proces konczy sie zatwierdzeniem czlowieka, agent max_autonomy 1 bez platnosci', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/change-mgmt-rollout.yaml'), 'utf8')) as { id: string; trigger: { event_type: string }; steps: { kind: string; intent_type?: string }[] };
    expect(proc.trigger.event_type).toMatch(/^evt\.change_mgmt\./);
    expect(proc.id).toBe('00000000-0000-4000-8000-000000004954');
    const last = proc.steps[proc.steps.length - 1];
    expect(last?.kind).toBe('approval');
    expect(last?.intent_type).toBe(CHANGE_APPROVAL_INTENT);
    const a = parse(readFileSync(resolve(ROOT, 'agents/change-mgmt/change-impact-assessor.yaml'), 'utf8')) as { max_autonomy: number; tools: string[]; skill_version_ids: string[] };
    expect(a.max_autonomy).toBeLessThanOrEqual(1);
    expect(a.tools).not.toContain('execute_payment');
    expect(a.skill_version_ids).toContain('00000000-0000-4000-8000-000000004944');
  });
});
