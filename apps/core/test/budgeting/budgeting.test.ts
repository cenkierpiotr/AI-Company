import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { BudgetingError, BudgetingService, type BudgetingActor } from '../../src/budgeting/service.js';
import { InMemoryBudgetingStore } from '../../src/budgeting/store.js';
import { createBudgeting, isBudgetingEnabled, parseVarianceBps } from '../../src/budgeting/wire.js';
import { BUDGET_APPROVE_INTENT, BUDGET_VARIANCE_INTENT, FakeActualsPort } from '../../src/budgeting/types.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN: BudgetingActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: BudgetingActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000000701' };
const flat = (v: number) => Array.from({ length: 12 }, (_, i) => ({ month: i + 1, planMinor: v }));

function setup(bps?: number) {
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const store = new InMemoryBudgetingStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const actuals = new FakeActualsPort();
  let n = 0;
  const svc = new BudgetingService({ clock, store, actuals, inbox, audit, varianceThresholdBps: bps, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, actuals, svc };
}

async function budget(s: ReturnType<typeof setup>, year = 2027) {
  const { costCenter } = await s.svc.createCostCenter({ code: 'sprzedaz', name: 'Sprzedaz Lumera' }, HUMAN);
  const { budget: b } = await s.svc.createBudget({ fiscalYear: year, costCenterId: costCenter.id, lines: flat(1000) }, AGENT);
  return { cc: costCenter, b };
}

describe('budgeting: centra kosztow i budzet', () => {
  it('centrum kosztow: kod normalizowany, duplikat idempotentny, zly kod odrzucony', async () => {
    const s = setup();
    const a = await s.svc.createCostCenter({ code: ' sprzedaz ', name: 'Sprzedaz' }, HUMAN);
    const b = await s.svc.createCostCenter({ code: 'SPRZEDAZ', name: 'Inna nazwa' }, HUMAN);
    expect(a.costCenter.code).toBe('SPRZEDAZ');
    expect([a.created, b.created]).toEqual([true, false]);
    expect(s.store.costCenters.size).toBe(1);
    await expect(s.svc.createCostCenter({ code: '', name: 'x' }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.createCostCenter({ code: 'AB', name: '' }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('budzet idempotentny po (rok, centrum); zly rok i nieznane centrum odrzucone', async () => {
    const s = setup();
    const { cc, b } = await budget(s);
    const again = await s.svc.createBudget({ fiscalYear: 2027, costCenterId: cc.id }, AGENT);
    expect(again.created).toBe(false);
    expect(again.budget.id).toBe(b.id);
    await expect(s.svc.createBudget({ fiscalYear: 1999, costCenterId: cc.id }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.createBudget({ fiscalYear: 2028, costCenterId: 'brak' }, AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('plan: dublowany miesiac, miesiac poza zakresem i wartosc ujemna lub ulamkowa = INVALID', async () => {
    const s = setup();
    const { b } = await budget(s);
    await expect(s.svc.setLines(b.id, [{ month: 1, planMinor: 1 }, { month: 1, planMinor: 2 }], HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.setLines(b.id, [{ month: 13, planMinor: 1 }], HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.setLines(b.id, [{ month: 1, planMinor: -5 }], HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.setLines(b.id, [{ month: 1, planMinor: 1.5 }], HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('zamkniete centrum nie przyjmuje budzetu; zamknac moze tylko czlowiek', async () => {
    const s = setup();
    const { cc } = await budget(s);
    await expect(s.svc.closeCostCenter(cc.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await s.svc.closeCostCenter(cc.id, HUMAN);
    await expect(s.svc.createBudget({ fiscalYear: 2028, costCenterId: cc.id }, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('budgeting: zatwierdzenie tylko czlowiek', () => {
  it('agent nie zatwierdza budzetu (FORBIDDEN), wniosek trafia do inboxu raz', async () => {
    const s = setup();
    const { b } = await budget(s);
    await expect(s.svc.approveBudget(b.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.approveBudget(b.id, { kind: 'system', id: 'cron' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.store.getBudget(b.id))?.status).toBe('draft');
    const r1 = await s.svc.requestApproval(b.id, AGENT);
    const r2 = await s.svc.requestApproval(b.id, AGENT);
    expect([r1.created, r2.created]).toEqual([true, false]);
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ type: BUDGET_APPROVE_INTENT, requiresContentPreview: true });
  });

  it('niekompletny plan blokuje wniosek i zatwierdzenie; zatwierdzony budzet jest niezmienny i nie zatwierdzi sie dwa razy', async () => {
    const s = setup();
    const { cc } = await budget(s);
    const { budget: partial } = await s.svc.createBudget({ fiscalYear: 2028, costCenterId: cc.id, lines: [{ month: 1, planMinor: 10 }] }, AGENT);
    await expect(s.svc.requestApproval(partial.id, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.approveBudget(partial.id, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    const full = (await s.store.listBudgets(2027))[0]!;
    expect((await s.svc.approveBudget(full.id, HUMAN)).status).toBe('approved');
    await expect(s.svc.approveBudget(full.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.setLines(full.id, flat(5), HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.requestApproval(full.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await s.store.listLines(full.id))[0]?.planMinor).toBe(1000);
  });
});

describe('budgeting: wykonanie, odchylenia, forecast', () => {
  it('syncActuals idempotentny; brak danych w porcie pomijany; zla wartosc odrzucona', async () => {
    const s = setup();
    const { b } = await budget(s);
    s.actuals.set('SPRZEDAZ', '2027-01', 1200);
    s.actuals.set('SPRZEDAZ', '2027-02', 900);
    expect(await s.svc.syncActuals(b.id, AGENT)).toBe(2);
    expect(await s.svc.syncActuals(b.id, AGENT)).toBe(0);
    s.actuals.set('SPRZEDAZ', '2027-03', -1);
    await expect(s.svc.syncActuals(b.id, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('odchylenia: delta i punkty bazowe, plan 0 i brak wykonania daja null', async () => {
    const s = setup();
    const { cc } = await budget(s);
    const { budget: b } = await s.svc.createBudget({ fiscalYear: 2029, costCenterId: cc.id, lines: [{ month: 1, planMinor: 1000 }, { month: 2, planMinor: 0 }, { month: 3, planMinor: 500 }] }, AGENT);
    s.actuals.set('SPRZEDAZ', '2029-01', 1200);
    s.actuals.set('SPRZEDAZ', '2029-02', 50);
    await s.svc.syncActuals(b.id, AGENT);
    const v = await s.svc.variance(b.id);
    expect(v[0]).toMatchObject({ deltaMinor: 200, deltaBps: 2000 });
    expect(v[1]).toMatchObject({ deltaMinor: 50, deltaBps: null });
    expect(v[2]).toMatchObject({ actualMinor: null, deltaMinor: null, deltaBps: null });
  });

  it('alert odchylenia powyzej progu tylko raz na (budzet, okres); w progu cisza; zero akcji poza inboxem', async () => {
    const s = setup(1000);
    const { b } = await budget(s);
    s.actuals.set('SPRZEDAZ', '2027-01', 1200);
    s.actuals.set('SPRZEDAZ', '2027-02', 1050);
    s.actuals.set('SPRZEDAZ', '2027-03', 700);
    await s.svc.syncActuals(b.id, AGENT);
    expect(await s.svc.checkVariance(b.id, AGENT)).toBe(2);
    expect(await s.svc.checkVariance(b.id, AGENT)).toBe(0);
    expect(s.inbox.items.map((i) => i.type)).toEqual([BUDGET_VARIANCE_INTENT, BUDGET_VARIANCE_INTENT]);
  });

  it('forecast: miesiace z wykonaniem = wykonanie, reszta skalowana wspolczynnikiem; bez wykonania = plan', async () => {
    const s = setup();
    const { b } = await budget(s);
    const none = await s.svc.forecast(b.id, AGENT);
    expect(none.every((l) => l.forecastMinor === 1000)).toBe(true);
    s.actuals.set('SPRZEDAZ', '2027-01', 1200);
    s.actuals.set('SPRZEDAZ', '2027-02', 1200);
    await s.svc.syncActuals(b.id, AGENT);
    const fc = await s.svc.forecast(b.id, AGENT);
    expect(fc[0]?.forecastMinor).toBe(1200);
    expect(fc[5]?.forecastMinor).toBe(1200);
    const rep = await s.svc.controllingReport(2027);
    expect(rep).toHaveLength(1);
    expect(rep[0]).toMatchObject({ planMinor: 12000, actualMinor: 2400, forecastMinor: 14400 });
  });
});

describe('budgeting: wire i definicje', () => {
  it('domyslnie wylaczony, wlaczany BUDGETING_ENABLED=1, prog z env', () => {
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date('2026-12-01T10:00:00Z')), inbox: new FakeInboxSink(), audit: new FakeAuditSink(), actuals: new FakeActualsPort() };
    expect(isBudgetingEnabled({})).toBe(false);
    expect(createBudgeting({ ...base, env: {} })).toBeUndefined();
    expect(createBudgeting({ ...base, env: { BUDGETING_ENABLED: '1' } })?.service).toBeInstanceOf(BudgetingService);
    expect(parseVarianceBps({ BUDGETING_VARIANCE_BPS: '500' })).toBe(500);
    expect(parseVarianceBps({ BUDGETING_VARIANCE_BPS: '0' })).toBe(1000);
    expect(new BudgetingError('INVALID', 'x').name).toBe('BudgetingError');
  });

  it('proces ma dokladnie jeden krok approval na intent.budgeting.approve; agent tylko z allowlisty', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/budgeting-cycle.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval')).toEqual([{ id: 'approval', kind: 'approval', zone: 'critical', intent_type: BUDGET_APPROVE_INTENT }]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric'];
    const a = parse(readFileSync(resolve(ROOT, 'agents/budgeting/budgeting-analyst.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
    for (const t of a.tools) expect(allow).toContain(t);
  });
});
