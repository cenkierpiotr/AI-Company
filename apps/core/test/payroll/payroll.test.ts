import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { PayrollError, PayrollService, type PayrollActor } from '../../src/payroll/service.js';
import { InMemoryPayrollStore } from '../../src/payroll/store.js';
import { createPayroll, isPayrollEnabled, parsePayrollRetentionDays } from '../../src/payroll/wire.js';
import { FakeDeductionsPort, PAYROLL_APPROVE_INTENT } from '../../src/payroll/types.js';

const ROOT = resolve(__dirname, '../../../..');
const E1 = '00000000-0000-4000-8000-0000000000c1';
const E2 = '00000000-0000-4000-8000-0000000000c2';
const HUMAN: PayrollActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: PayrollActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000000781' };

function setup(retentionDays?: number) {
  const clock = new FakeClock(new Date('2027-02-01T10:00:00Z'));
  const store = new InMemoryPayrollStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const deductions = new FakeDeductionsPort(2000);
  let n = 0;
  const svc = new PayrollService({ clock, store, deductions, inbox, audit, retentionDays, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, deductions, svc };
}

async function staffed(s: ReturnType<typeof setup>) {
  await s.svc.addEmployee({ employeeRef: E1, contractKind: 'employment', baseMinor: 16_000 }, HUMAN);
  await s.svc.addEmployee({ employeeRef: E2, contractKind: 'mandate', baseMinor: 8000 }, HUMAN);
  await s.svc.recordTimesheet({ employeeRef: E1, period: '2027-01', hoursWorked: 160, overtimeHours: 10, absenceDays: 0 }, AGENT);
  await s.svc.recordTimesheet({ employeeRef: E2, period: '2027-01', hoursWorked: 160, absenceDays: 2 }, AGENT);
}

describe('payroll: pracownicy i czas pracy', () => {
  it('pracownika dodaje tylko czlowiek; duplikat idempotentny; zly uuid, umowa i stawka odrzucone', async () => {
    const s = setup();
    await expect(s.svc.addEmployee({ employeeRef: E1, contractKind: 'employment', baseMinor: 1 }, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.addEmployee({ employeeRef: E1, contractKind: 'employment', baseMinor: 100 }, HUMAN)).created).toBe(true);
    expect((await s.svc.addEmployee({ employeeRef: E1, contractKind: 'b2b', baseMinor: 999 }, HUMAN)).created).toBe(false);
    expect(s.store.employees.get(E1)?.baseMinor).toBe(100);
    await expect(s.svc.addEmployee({ employeeRef: 'x', contractKind: 'employment', baseMinor: 1 }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addEmployee({ employeeRef: E2, contractKind: 'zlecenie' as 'b2b', baseMinor: 1 }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addEmployee({ employeeRef: E2, contractKind: 'b2b', baseMinor: -1 }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.changeBase(E1, 200, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.changeBase(E2, 200, HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('czas pracy: zakresy, nieznany i nieaktywny pracownik, nadpisanie wpisu', async () => {
    const s = setup();
    await s.svc.addEmployee({ employeeRef: E1, contractKind: 'employment', baseMinor: 100 }, HUMAN);
    const ok = { employeeRef: E1, period: '2027-01', hoursWorked: 100 };
    await expect(s.svc.recordTimesheet({ ...ok, period: '2027-13' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordTimesheet({ ...ok, hoursWorked: -1 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordTimesheet({ ...ok, hoursWorked: 7.5 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordTimesheet({ ...ok, absenceDays: 32 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordTimesheet({ ...ok, employeeRef: E2 }, AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await s.svc.recordTimesheet(ok, AGENT);
    await s.svc.recordTimesheet({ ...ok, hoursWorked: 120 }, AGENT);
    expect(s.store.timesheets.size).toBe(1);
    expect(s.store.timesheets.get(`${E1}|2027-01`)?.hoursWorked).toBe(120);
    await s.svc.deactivateEmployee(E1, HUMAN);
    await expect(s.svc.recordTimesheet(ok, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.deactivateEmployee(E1, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('retencja RODO: wpisy czasu pracy znikaja po terminie, nie wczesniej; nieaktywny dostaje date retencji', async () => {
    const s = setup(4015);
    await s.svc.addEmployee({ employeeRef: E1, contractKind: 'employment', baseMinor: 100 }, HUMAN);
    await s.svc.recordTimesheet({ employeeRef: E1, period: '2027-01', hoursWorked: 100 }, AGENT);
    expect(s.store.timesheets.get(`${E1}|2027-01`)?.retentionUntil).toBe('2038-01-29');
    expect((await s.svc.deactivateEmployee(E1, HUMAN)).retentionUntil).toBe('2038-01-29');
    expect(await s.svc.purgeExpired(AGENT)).toBe(0);
    s.clock.advance(4015 * 86_400_000);
    expect(await s.svc.purgeExpired(AGENT)).toBe(0);
    s.clock.advance(86_400_000);
    expect(await s.svc.purgeExpired(AGENT)).toBe(1);
    expect(await s.svc.purgeExpired(AGENT)).toBe(0);
    expect(s.store.timesheets.size).toBe(0);
  });
});

describe('payroll: lista plac (szkic)', () => {
  it('obliczenia: nadgodziny 1.5x, potracenie nieobecnosci, potracenia z portu, net = brutto - potracenia', async () => {
    const s = setup();
    await staffed(s);
    const { lines } = await s.svc.prepareRun('2027-01', AGENT);
    const l1 = lines.find((l) => l.employeeRef === E1)!;
    const l2 = lines.find((l) => l.employeeRef === E2)!;
    // E1: 16000 + 10 * floor(16000*15/1600)=150 => 17500; potracenia 20% = 3500
    expect(l1).toMatchObject({ grossMinor: 17_500, deductionsMinor: 3500, netMinor: 14_000 });
    // E2: 8000 - floor(8000*2/21)=761 => 7239; potracenia floor(7239*0.2)=1447
    expect(l2).toMatchObject({ grossMinor: 7239, deductionsMinor: 1447, netMinor: 5792 });
  });

  it('brak czasu pracy lub brak aktywnych pracownikow = INVALID; zly okres odrzucony', async () => {
    const s = setup();
    await expect(s.svc.prepareRun('2027-01', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await s.svc.addEmployee({ employeeRef: E1, contractKind: 'employment', baseMinor: 100 }, HUMAN);
    await expect(s.svc.prepareRun('2027-01', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.prepareRun('styczen', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('stawka potracen poza zakresem z portu = INVALID', async () => {
    const s = setup();
    await staffed(s);
    s.deductions.bps.set('employment', 10_001);
    await expect(s.svc.prepareRun('2027-01', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('prepareRun idempotentny: draft jest przeliczany bez duplikatu, zmiana stawki widoczna', async () => {
    const s = setup();
    await staffed(s);
    const a = await s.svc.prepareRun('2027-01', AGENT);
    await s.svc.changeBase(E1, 20_000, HUMAN);
    const b = await s.svc.prepareRun('2027-01', AGENT);
    expect([a.created, b.created]).toEqual([true, false]);
    expect(b.run.id).toBe(a.run.id);
    expect(s.store.runs.size).toBe(1);
    expect(b.lines).toHaveLength(2);
    expect(b.lines.find((l) => l.employeeRef === E1)?.grossMinor).toBe(20_000 + 10 * 187);
  });

  it('pracownik z zerowa stawka i duza nieobecnoscia: brutto nie spada ponizej 0', async () => {
    const s = setup();
    await s.svc.addEmployee({ employeeRef: E1, contractKind: 'b2b', baseMinor: 0 }, HUMAN);
    await s.svc.recordTimesheet({ employeeRef: E1, period: '2027-01', hoursWorked: 0, absenceDays: 31 }, AGENT);
    const { lines } = await s.svc.prepareRun('2027-01', AGENT);
    expect(lines[0]).toMatchObject({ grossMinor: 0, deductionsMinor: 0, netMinor: 0 });
  });
});

describe('payroll: zatwierdzenie i wyplata tylko draft + czlowiek', () => {
  it('agent nie zatwierdza; wniosek do inboxu raz, bez danych osobowych i kwot indywidualnych', async () => {
    const s = setup();
    await staffed(s);
    const { run } = await s.svc.prepareRun('2027-01', AGENT);
    await expect(s.svc.approveRun(run.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.approveRun(run.id, { kind: 'system', id: 'cron' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const r1 = await s.svc.requestRunApproval(run.id, AGENT);
    const r2 = await s.svc.requestRunApproval(run.id, AGENT);
    expect([r1.created, r2.created]).toEqual([true, false]);
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ type: PAYROLL_APPROVE_INTENT, requiresContentPreview: true });
    const dump = JSON.stringify(s.inbox.items);
    expect(dump).not.toContain(E1);
    expect(dump).not.toContain('17500');
  });

  it('szkic wyplaty tylko po zatwierdzeniu; zatwierdzona lista niezmienna i jednorazowa; czas pracy zablokowany', async () => {
    const s = setup();
    await staffed(s);
    const { run } = await s.svc.prepareRun('2027-01', AGENT);
    await expect(s.svc.payoutDraft(run.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.buildDra(run.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await s.svc.approveRun(run.id, HUMAN)).status).toBe('approved');
    await expect(s.svc.approveRun(run.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.requestRunApproval(run.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.recordTimesheet({ employeeRef: E1, period: '2027-01', hoursWorked: 1 }, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.changeBase(E1, 1, HUMAN);
    const again = await s.svc.prepareRun('2027-01', AGENT);
    expect(again.created).toBe(false);
    expect(again.lines.find((l) => l.employeeRef === E1)?.grossMinor).toBe(17_500);
    const draft = await s.svc.payoutDraft(run.id);
    expect(draft.status).toBe('draft');
    expect(draft.items.map((i) => i.netMinor).sort((a, b) => a - b)).toEqual([5792, 14_000]);
    await expect(s.svc.approveRun('brak', HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('DRA: szkic z zatwierdzonej listy z sumami, idempotentny; zatwierdzenie tylko czlowiek i raz', async () => {
    const s = setup();
    await staffed(s);
    const { run } = await s.svc.prepareRun('2027-01', AGENT);
    await s.svc.approveRun(run.id, HUMAN);
    const a = await s.svc.buildDra(run.id, AGENT);
    const b = await s.svc.buildDra(run.id, AGENT);
    expect([a.created, b.created]).toEqual([true, false]);
    expect(a.dra).toMatchObject({ status: 'draft', employeesCount: 2, totalGrossMinor: 24_739, totalDeductionsMinor: 4947 });
    const q1 = await s.svc.requestDraApproval(a.dra.id, AGENT);
    const q2 = await s.svc.requestDraApproval(a.dra.id, AGENT);
    expect([q1.created, q2.created]).toEqual([true, false]);
    await expect(s.svc.approveDra(a.dra.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.approveDra(a.dra.id, HUMAN)).status).toBe('approved');
    await expect(s.svc.approveDra(a.dra.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.requestDraApproval(a.dra.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.approveDra('brak', HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(s.svc.requestDraApproval('brak', AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('payroll: wire i definicje', () => {
  it('domyslnie wylaczony, wlaczany PAYROLL_ENABLED=1, retencja z env', () => {
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date('2027-02-01T10:00:00Z')), inbox: new FakeInboxSink(), audit: new FakeAuditSink(), deductions: new FakeDeductionsPort() };
    expect(isPayrollEnabled({})).toBe(false);
    expect(createPayroll({ ...base, env: {} })).toBeUndefined();
    expect(createPayroll({ ...base, env: { PAYROLL_ENABLED: '1' } })?.service).toBeInstanceOf(PayrollService);
    expect(parsePayrollRetentionDays({ PAYROLL_RETENTION_DAYS: '5000' })).toBe(5000);
    expect(parsePayrollRetentionDays({ PAYROLL_RETENTION_DAYS: '99999' })).toBe(4015);
    expect(new PayrollError('INVALID', 'x').name).toBe('PayrollError');
  });

  it('proces ma dokladnie jeden krok approval na intent.payroll.approve; agent tylko z allowlisty', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/payroll-monthly.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval')).toEqual([{ id: 'approval', kind: 'approval', zone: 'critical', intent_type: PAYROLL_APPROVE_INTENT }]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric'];
    const a = parse(readFileSync(resolve(ROOT, 'agents/payroll/payroll-clerk.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
    for (const t of a.tools) expect(allow).toContain(t);
  });
});

describe('payroll: separacja obowiazkow (SoD)', () => {
  const OTHER: PayrollActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a2' };
  it('twórca listy nie zatwierdza wlasnej listy; inny czlowiek tak', async () => {
    const s = setup();
    await staffed(s);
    const { run } = await s.svc.prepareRun('2027-01', HUMAN);
    expect(run.createdBy).toBe(HUMAN.id);
    await expect(s.svc.approveRun(run.id, HUMAN)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(s.store.runs.get(run.id)?.status).toBe('draft');
    expect((await s.svc.approveRun(run.id, OTHER)).status).toBe('approved');
  });
  it('lista przygotowana przez agenta: dowolny czlowiek zatwierdza', async () => {
    const s = setup();
    await staffed(s);
    const { run } = await s.svc.prepareRun('2027-01', AGENT);
    expect((await s.svc.approveRun(run.id, HUMAN)).status).toBe('approved');
  });
});
