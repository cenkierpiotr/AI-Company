import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakeProjectDirectory } from '../../src/table-kit/table.js';
import { FakeInvoiceDraftSink } from '../../src/service-billing/ports.js';
import { registerServiceBillingRoutes } from '../../src/service-billing/routes.js';
import { ServiceBillingService, type ServiceBillingActor } from '../../src/service-billing/service.js';
import { InMemoryServiceBillingStore } from '../../src/service-billing/store.js';
import { BILLING_DRAFT_INTENT, DEFAULT_VAT_RATE_BP, lineAmountMinor, vatMinor } from '../../src/service-billing/types.js';
import { createServiceBilling, isServiceBillingEnabled } from '../../src/service-billing/wire.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN: ServiceBillingActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: ServiceBillingActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000004933' };
const PROJECT = '00000000-0000-4000-8000-0000000000b1';
const CLIENT = 'klient-lumera-01';

function setup() {
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const store = new InMemoryServiceBillingStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const sink = new FakeInvoiceDraftSink();
  const projects = new FakeProjectDirectory();
  projects.add({ id: PROJECT, title: 'Wdrozenie Lumera Portal' });
  let n = 0;
  const svc = new ServiceBillingService({ clock, store, projects, invoiceDrafts: sink, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, sink, svc };
}
type S = ReturnType<typeof setup>;
const rate = (s: S, hourlyRateMinor = 15000, role = 'konsultant') => s.svc.addRateCard({ clientRef: CLIENT, role, hourlyRateMinor, validFrom: '2026-01-01' }, HUMAN);
const log = (s: S, key: string, minutes: number, over: Partial<{ workedOn: string; role: string; billable: boolean }> = {}) =>
  s.svc.logTime({ entryKey: key, projectId: PROJECT, clientRef: CLIENT, workedOn: over.workedOn ?? '2026-11-10', minutes, role: over.role ?? 'konsultant', description: 'Warsztat wymagan', billable: over.billable }, AGENT);
const logApproved = async (s: S, key: string, minutes: number, over: Parameters<typeof log>[3] = {}) => {
  const { entry } = await log(s, key, minutes, over);
  return s.svc.approveEntry(entry.id, HUMAN);
};
const PERIOD = { clientRef: CLIENT, periodFrom: '2026-11-01', periodTo: '2026-11-30' };

describe('service-billing: arytmetyka', () => {
  it('zaokraglenie half up do calych groszy', () => {
    expect(lineAmountMinor(60, 15000)).toBe(15000);
    expect(lineAmountMinor(1, 15000)).toBe(250);
    expect(lineAmountMinor(1, 100)).toBe(2); // 1,67 gr -> 2
    expect(lineAmountMinor(1, 90)).toBe(2); // 1,5 gr -> 2 (half up)
    expect(lineAmountMinor(1, 89)).toBe(1); // 1,48 gr -> 1
    expect(vatMinor(10000, DEFAULT_VAT_RATE_BP)).toBe(2300);
    expect(vatMinor(1, DEFAULT_VAT_RATE_BP)).toBe(0);
    expect(vatMinor(3, DEFAULT_VAT_RATE_BP)).toBe(1); // 0,69 gr -> 1
  });
});

describe('service-billing: wpisy czasu i cennik', () => {
  it('idempotencja wpisu i stawki po kluczu unikalnym', async () => {
    const s = setup();
    expect((await rate(s)).created).toBe(true);
    expect((await rate(s)).created).toBe(false);
    expect((await log(s, 'k1', 60)).created).toBe(true);
    expect((await log(s, 'k1', 60)).created).toBe(false);
    expect(s.store.entries.rows.size).toBe(1);
  });
  it('skrajne: 0 minut, 1441 minut, 1440 ok, bledna data, brak projektu, zla stawka', async () => {
    const s = setup();
    await expect(log(s, 'a', 0)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(log(s, 'b', 1441)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(log(s, 'c', 1.5)).rejects.toMatchObject({ code: 'INVALID' });
    expect((await log(s, 'd', 1440)).created).toBe(true);
    await expect(log(s, 'e', 10, { workedOn: '2026-02-30' })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.logTime({ entryKey: 'f', projectId: 'brak', clientRef: CLIENT, workedOn: '2026-11-10', minutes: 5, role: 'x', description: 'x' }, AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(rate(s, 0)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addRateCard({ clientRef: CLIENT, role: 'x', hourlyRateMinor: 100, validFrom: '2026-05-01', validTo: '2026-04-01' }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
  });
  it('zatwierdzanie wpisu tylko czlowiek', async () => {
    const s = setup();
    const { entry } = await log(s, 'k1', 30);
    await expect(s.svc.approveEntry(entry.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.approveEntry(entry.id, HUMAN)).status).toBe('approved');
    await expect(s.svc.approveEntry('brak', HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('service-billing: rozliczenie i szkice', () => {
  it('happy path: T&M + ryczalt, netto/VAT 23%/brutto, inbox, hand-off po zatwierdzeniu', async () => {
    const s = setup();
    await rate(s);
    await logApproved(s, 'k1', 90); // 22500
    await logApproved(s, 'k2', 37); // 9250 (37*15000/60 = 9250)
    await logApproved(s, 'k3', 60, { billable: false }); // pomijany
    const { entry: draftOnly } = await log(s, 'k4', 60); // niezatwierdzony, pomijany
    const prev = await s.svc.previewSettlement(CLIENT, '2026-11-01', '2026-11-30');
    expect(prev.netMinor).toBe(31750);
    const r = await s.svc.createInvoiceDraft({ ...PERIOD, fixed: [{ description: 'Ryczalt: opieka powdrozeniowa', amountMinor: 50000 }] }, AGENT);
    expect(r.created).toBe(true);
    expect(r.draft).toMatchObject({ netMinor: 81750, vatRateBp: 2300, vatMinor: 18803, grossMinor: 100553, status: 'draft', currency: 'PLN' });
    expect(r.lines).toHaveLength(3);
    expect(s.inbox.items[0]?.type).toBe(BILLING_DRAFT_INTENT);
    expect((await s.store.entries.list({ status: 'invoiced' })).length).toBe(2);
    expect((await s.store.entries.get(draftOnly.id))?.status).toBe('draft');
    await expect(s.svc.handOffDraft(r.draft.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.approveDraft(r.draft.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(s.sink.calls).toBe(0);
    expect((await s.svc.approveDraft(r.draft.id, HUMAN)).approvedBy).toBe(HUMAN.id);
    await expect(s.svc.approveDraft(r.draft.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.handOffDraft(r.draft.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const h = await s.svc.handOffDraft(r.draft.id, HUMAN);
    expect(h.status).toBe('handed_off');
    expect(s.sink.received.get(r.draft.id)?.grossMinor).toBe(100553);
    const again = await s.svc.handOffDraft(r.draft.id, HUMAN);
    expect(again.externalRef).toBe(h.externalRef);
    expect(s.sink.calls).toBe(1);
    expect(s.sink.received.size).toBe(1);
  });
  it('idempotencja szkicu i brak podwojnego rozliczenia tego samego wpisu', async () => {
    const s = setup();
    await rate(s);
    await logApproved(s, 'k1', 60);
    const a = await s.svc.createInvoiceDraft(PERIOD, AGENT);
    const b = await s.svc.createInvoiceDraft(PERIOD, AGENT);
    expect(b.created).toBe(false);
    expect(b.draft.id).toBe(a.draft.id);
    expect(s.store.drafts.rows.size).toBe(1);
    // inny, nakladajacy sie okres: wpis juz invoiced, wiec nie ma czego rozliczac
    await expect(s.svc.createInvoiceDraft({ clientRef: CLIENT, periodFrom: '2026-11-05', periodTo: '2026-11-20' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    expect(s.store.lines.rows.size).toBe(1);
    // nowy wpis w nakladajacym sie okresie trafia tylko do nowego szkicu
    await logApproved(s, 'k2', 30, { workedOn: '2026-11-12' });
    const c = await s.svc.createInvoiceDraft({ clientRef: CLIENT, periodFrom: '2026-11-05', periodTo: '2026-11-20' }, AGENT);
    expect(c.lines).toHaveLength(1);
    const ids = [...s.store.lines.rows.values()].map((l) => l.entryId);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('brak stawki, brak wpisow, zla data okresu', async () => {
    const s = setup();
    await expect(s.svc.createInvoiceDraft(PERIOD, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await logApproved(s, 'k1', 60);
    await expect(s.svc.createInvoiceDraft(PERIOD, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    expect((await s.store.entries.list({ status: 'invoiced' })).length).toBe(0);
    await expect(s.svc.createInvoiceDraft({ ...PERIOD, periodTo: '2026-10-01' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });
  it('stawka obowiazujaca w dniu pracy (waznosc od-do)', async () => {
    const s = setup();
    await s.svc.addRateCard({ clientRef: CLIENT, role: 'konsultant', hourlyRateMinor: 10000, validFrom: '2026-01-01', validTo: '2026-10-31' }, HUMAN);
    await s.svc.addRateCard({ clientRef: CLIENT, role: 'konsultant', hourlyRateMinor: 20000, validFrom: '2026-11-01' }, HUMAN);
    await logApproved(s, 'k1', 60, { workedOn: '2026-11-15' });
    const prev = await s.svc.previewSettlement(CLIENT, '2026-11-01', '2026-11-30');
    expect(prev.lines[0]?.rateMinor).toBe(20000);
    const old = await s.svc.previewSettlement(CLIENT, '2026-10-01', '2026-10-31');
    expect(old.lines).toHaveLength(0);
  });
  it('sam ryczalt tworzy szkic, kwota ryczaltu musi byc dodatnia', async () => {
    const s = setup();
    await expect(s.svc.createInvoiceDraft({ ...PERIOD, fixed: [{ description: 'x', amountMinor: 0 }] }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    const r = await s.svc.createInvoiceDraft({ ...PERIOD, fixed: [{ description: 'Milestone 1', amountMinor: 100000 }] }, AGENT);
    expect(r.draft.grossMinor).toBe(123000);
  });
});

describe('service-billing: wire, trasy i definicje', () => {
  it('modul wylaczony domyslnie', () => {
    expect(isServiceBillingEnabled({})).toBe(false);
    expect(isServiceBillingEnabled({ SERVICE_BILLING_ENABLED: '1' })).toBe(true);
    const s = setup();
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date(0)), inbox: s.inbox, audit: s.audit, projects: new FakeProjectDirectory() };
    expect(createServiceBilling({ ...base, env: {} })).toBeUndefined();
    expect(createServiceBilling({ ...base, env: { SERVICE_BILLING_ENABLED: '1' } })?.service).toBeInstanceOf(ServiceBillingService);
  });
  it('trasy: 409 gdy modul wylaczony, 403 dla viewer, 200 dla approver', async () => {
    const s = setup();
    const mk = async (service: ServiceBillingService | undefined, role: 'admin' | 'viewer') => {
      const app = Fastify();
      registerServiceBillingRoutes(app, { service, authenticate: async () => ({ id: HUMAN.id, role }) });
      await app.ready();
      return app;
    };
    const off = await mk(undefined, 'admin');
    const r1 = await off.inject({ method: 'POST', url: '/api/v1/service-billing/rates', payload: {} });
    expect(r1.statusCode).toBe(409);
    expect(r1.json()).toMatchObject({ code: 'SERVICE_BILLING_DISABLED' });
    const viewer = await mk(s.svc, 'viewer');
    expect((await viewer.inject({ method: 'POST', url: '/api/v1/service-billing/rates', payload: {} })).statusCode).toBe(403);
    const on = await mk(s.svc, 'admin');
    const ok = await on.inject({ method: 'POST', url: '/api/v1/service-billing/rates', payload: { clientRef: CLIENT, role: 'konsultant', hourlyRateMinor: 15000, validFrom: '2026-01-01' } });
    expect(ok.statusCode).toBe(200);
    expect((await on.inject({ method: 'POST', url: '/api/v1/service-billing/rates', payload: { clientRef: CLIENT } })).statusCode).toBe(400);
  });
  it('proces konczy sie zatwierdzeniem czlowieka, agent max_autonomy 1 bez platnosci', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/service-billing-invoice-draft.yaml'), 'utf8')) as { id: string; steps: { kind: string; intent_type?: string }[] };
    const last = proc.steps[proc.steps.length - 1];
    expect(proc.id).toBe('00000000-0000-4000-8000-000000004953');
    expect(last?.kind).toBe('approval');
    expect(last?.intent_type).toBe('intent.service_billing.invoice_draft_approval');
    const a = parse(readFileSync(resolve(ROOT, 'agents/service-billing/billing-drafter.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBeLessThanOrEqual(1);
    expect(a.tools).not.toContain('execute_payment');
  });
});
