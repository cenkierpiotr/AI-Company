import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { StrategyError, StrategyService, type StrategyActor } from '../../src/strategy/service.js';
import { InMemoryStrategyStore } from '../../src/strategy/store.js';
import { createStrategy, isStrategyEnabled, parseKpiAlertBps } from '../../src/strategy/wire.js';
import { FakeKpiPort, STRATEGY_ACTIVATE_INTENT, STRATEGY_KPI_ALERT_INTENT } from '../../src/strategy/types.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN: StrategyActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: StrategyActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000000761' };

function setup(bps?: number) {
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const store = new InMemoryStrategyStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const kpiPort = new FakeKpiPort();
  let n = 0;
  const svc = new StrategyService({ clock, store, kpiPort, inbox, audit, kpiAlertBps: bps, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, kpiPort, svc };
}

async function objective(s: ReturnType<typeof setup>) {
  const { objective: o } = await s.svc.createObjective({ period: '2027-Q1', title: 'Wzrost sprzedazy Lumera' }, AGENT);
  const { keyResult: k } = await s.svc.addKeyResult({ objectiveId: o.id, title: 'Nowi klienci', targetValue: 100, startValue: 20 }, AGENT);
  return { o, k };
}

describe('strategy: cele i rezultaty', () => {
  it('cel idempotentny po (okres, tytul); zly okres i pusty tytul odrzucone', async () => {
    const s = setup();
    const a = await s.svc.createObjective({ period: '2027-Q1', title: '  Wzrost  ' }, AGENT);
    const b = await s.svc.createObjective({ period: '2027-Q1', title: 'Wzrost' }, AGENT);
    expect([a.created, b.created]).toEqual([true, false]);
    expect(s.store.objectives.size).toBe(1);
    await expect(s.svc.createObjective({ period: '2027-Q5', title: 'x' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.createObjective({ period: '2027-Q1', title: '   ' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('rezultat: duplikat idempotentny, cel rowny startowi, ulamek i wartosc ujemna = INVALID, nieznany cel = NOT_FOUND', async () => {
    const s = setup();
    const { o, k } = await objective(s);
    const again = await s.svc.addKeyResult({ objectiveId: o.id, title: 'Nowi klienci', targetValue: 100, startValue: 20 }, AGENT);
    expect(again.created).toBe(false);
    expect(again.keyResult.id).toBe(k.id);
    await expect(s.svc.addKeyResult({ objectiveId: o.id, title: 'A', targetValue: 20, startValue: 20 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addKeyResult({ objectiveId: o.id, title: 'B', targetValue: 1.5 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addKeyResult({ objectiveId: o.id, title: 'C', targetValue: 5, startValue: -1 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addKeyResult({ objectiveId: 'brak', title: 'D', targetValue: 5 }, AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('strategy: aktywacja tylko czlowiek', () => {
  it('agent nie aktywuje (FORBIDDEN); wniosek trafia do inboxu raz; cel bez rezultatow = INVALID', async () => {
    const s = setup();
    const { objective: empty } = await s.svc.createObjective({ period: '2027-Q2', title: 'Pusty' }, AGENT);
    await expect(s.svc.requestActivation(empty.id, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.activateObjective(empty.id, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    const { o } = await objective(s);
    await expect(s.svc.activateObjective(o.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.activateObjective(o.id, { kind: 'system', id: 'cron' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.store.getObjective(o.id))?.status).toBe('draft');
    const r1 = await s.svc.requestActivation(o.id, AGENT);
    const r2 = await s.svc.requestActivation(o.id, AGENT);
    expect([r1.created, r2.created]).toEqual([true, false]);
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ type: STRATEGY_ACTIVATE_INTENT, requiresContentPreview: true });
  });

  it('aktywacja jednorazowa; zamkniecie tylko czlowiek i tylko z aktywnego; po aktywacji brak nowych rezultatow', async () => {
    const s = setup();
    const { o } = await objective(s);
    await expect(s.svc.closeObjective(o.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await s.svc.activateObjective(o.id, HUMAN)).status).toBe('active');
    await expect(s.svc.activateObjective(o.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.requestActivation(o.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.addKeyResult({ objectiveId: o.id, title: 'Nowy', targetValue: 5 }, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.closeObjective(o.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.closeObjective(o.id, HUMAN)).status).toBe('closed');
  });
});

describe('strategy: postep i KPI', () => {
  it('postep tylko dla aktywnego celu; procent w bps ograniczony do 0-10000; srednia z rezultatow', async () => {
    const s = setup();
    const { o, k } = await objective(s);
    await expect(s.svc.recordProgress(k.id, 60, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.addKeyResult({ objectiveId: o.id, title: 'Retencja', targetValue: 10 }, AGENT);
    await s.svc.activateObjective(o.id, HUMAN);
    await s.svc.recordProgress(k.id, 60, AGENT);
    expect((await s.svc.progress(o.id)).keyResults.find((x) => x.id === k.id)?.progressBps).toBe(5000);
    await s.svc.recordProgress(k.id, 500, AGENT);
    expect((await s.svc.progress(o.id)).keyResults.find((x) => x.id === k.id)?.progressBps).toBe(10_000);
    await s.svc.recordProgress(k.id, 0, AGENT);
    expect((await s.svc.progress(o.id)).progressBps).toBe(0);
    await expect(s.svc.recordProgress(k.id, -1, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordProgress('brak', 1, AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('cel bez rezultatow: progress = null', async () => {
    const s = setup();
    const { objective: o } = await s.svc.createObjective({ period: '2027-Q3', title: 'Bez KR' }, AGENT);
    expect((await s.svc.progress(o.id)).progressBps).toBeNull();
  });

  it('KPI: kod normalizowany, duplikat idempotentny, zly kierunek i cel ujemny odrzucone', async () => {
    const s = setup();
    const a = await s.svc.defineKpi({ code: ' nps ', name: 'NPS', direction: 'up', target: 50 }, AGENT);
    const b = await s.svc.defineKpi({ code: 'NPS', name: 'Inna', direction: 'up', target: 60 }, AGENT);
    expect([a.created, b.created]).toEqual([true, false]);
    expect(a.kpi.code).toBe('NPS');
    await expect(s.svc.defineKpi({ code: 'X', name: 'n', direction: 'up', target: 1 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.defineKpi({ code: 'ABC', name: 'n', direction: 'side' as 'up', target: 1 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.defineKpi({ code: 'ABC', name: 'n', direction: 'up', target: -1 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('syncKpi idempotentny, brak danych pomijany, zly okres i wartosc odrzucone', async () => {
    const s = setup();
    const { kpi } = await s.svc.defineKpi({ code: 'NPS', name: 'NPS', direction: 'up', target: 50 }, AGENT);
    expect(await s.svc.syncKpi(kpi.id, '2027-01', AGENT)).toBe(false);
    s.kpiPort.set('NPS', '2027-01', 40);
    expect(await s.svc.syncKpi(kpi.id, '2027-01', AGENT)).toBe(true);
    expect(await s.svc.syncKpi(kpi.id, '2027-01', AGENT)).toBe(false);
    await expect(s.svc.syncKpi(kpi.id, '2027-13', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.syncKpi('brak', '2027-01', AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    s.kpiPort.set('NPS', '2027-02', -3);
    await expect(s.svc.syncKpi(kpi.id, '2027-02', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('alert KPI: kierunek up i down, raz na (KPI, okres), w progu cisza, tylko inbox', async () => {
    const s = setup(1000);
    const up = (await s.svc.defineKpi({ code: 'NPS', name: 'NPS', direction: 'up', target: 100 }, AGENT)).kpi;
    const down = (await s.svc.defineKpi({ code: 'CHURN', name: 'Rezygnacje', direction: 'down', target: 100 }, AGENT)).kpi;
    s.kpiPort.set('NPS', '2027-01', 80);
    s.kpiPort.set('NPS', '2027-02', 95);
    s.kpiPort.set('CHURN', '2027-01', 130);
    s.kpiPort.set('CHURN', '2027-02', 70);
    for (const k of [up, down]) for (const p of ['2027-01', '2027-02']) await s.svc.syncKpi(k.id, p, AGENT);
    expect(await s.svc.checkKpis(AGENT)).toBe(2);
    expect(await s.svc.checkKpis(AGENT)).toBe(0);
    expect(s.inbox.items.map((i) => i.type)).toEqual([STRATEGY_KPI_ALERT_INTENT, STRATEGY_KPI_ALERT_INTENT]);
    const st = await s.svc.kpiStatuses(up.id);
    expect(st.map((x) => [x.adverseBps, x.onTrack])).toEqual([[2000, false], [500, true]]);
  });

  it('KPI z celem 0: wartosc dodatnia dla down = pelne odchylenie', async () => {
    const s = setup();
    const k = (await s.svc.defineKpi({ code: 'INCIDENTS', name: 'Incydenty', direction: 'down', target: 0 }, AGENT)).kpi;
    s.kpiPort.set('INCIDENTS', '2027-01', 3);
    await s.svc.syncKpi(k.id, '2027-01', AGENT);
    expect((await s.svc.kpiStatuses(k.id))[0]).toMatchObject({ adverseBps: 10_000, onTrack: false });
  });
});

describe('strategy: wire i definicje', () => {
  it('domyslnie wylaczony, wlaczany STRATEGY_ENABLED=1, prog z env', () => {
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date('2026-12-01T10:00:00Z')), inbox: new FakeInboxSink(), audit: new FakeAuditSink(), kpiPort: new FakeKpiPort() };
    expect(isStrategyEnabled({})).toBe(false);
    expect(createStrategy({ ...base, env: {} })).toBeUndefined();
    expect(createStrategy({ ...base, env: { STRATEGY_ENABLED: '1' } })?.service).toBeInstanceOf(StrategyService);
    expect(parseKpiAlertBps({ STRATEGY_KPI_ALERT_BPS: '500' })).toBe(500);
    expect(parseKpiAlertBps({ STRATEGY_KPI_ALERT_BPS: '0' })).toBe(1000);
    expect(new StrategyError('INVALID', 'x').name).toBe('StrategyError');
  });

  it('proces ma dokladnie jeden krok approval na intent.strategy.activate; agent tylko z allowlisty', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/strategy-okr-cycle.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval')).toEqual([{ id: 'approval', kind: 'approval', zone: 'critical', intent_type: STRATEGY_ACTIVATE_INTENT }]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric'];
    const a = parse(readFileSync(resolve(ROOT, 'agents/strategy/strategy-analyst.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
    for (const t of a.tools) expect(allow).toContain(t);
  });
});
