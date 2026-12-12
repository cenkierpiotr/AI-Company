import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakeCrmLookup, FakeKsefInvoicePort, FakeReceivables } from '../../src/sales-invoicing/ports.js';
import { registerSalesInvoicingRoutes, type SalesInvoicingIdentity } from '../../src/sales-invoicing/routes.js';
import { SalesInvoicingError, SalesInvoicingService, computeTotals, type InvoicingActor } from '../../src/sales-invoicing/service.js';
import { InMemorySalesInvoicingStore } from '../../src/sales-invoicing/store.js';
import { INVOICE_CORRECTION_INTENT, INVOICE_ISSUE_INTENT, type InvoiceLine } from '../../src/sales-invoicing/types.js';
import { createSalesInvoicing, isSalesInvoicingEnabled, parseKsefMode } from '../../src/sales-invoicing/wire.js';

const ROOT = resolve(__dirname, '../../../..');
const BUYER = '11111111-1111-4111-8111-111111111111';
const AGENT: InvoicingActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000000f48' };
const HUMAN_A: InvoicingActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const HUMAN_B: InvoicingActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a2' };
const LINES: InvoiceLine[] = [
  { description: 'Usluga wdrozeniowa Lumera', quantity: 2, unitNetMinor: 10_000, vatPercent: 23 },
  { description: 'Abonament roczny', quantity: 1, unitNetMinor: 5_000, vatPercent: 8 },
];
const DRAFT = { buyerRef: BUYER, lines: LINES, issueDate: '2026-12-10', dueDate: '2026-12-24', idempotencyKey: 'ord-1' };

function setup(opts: { mode?: 'draft' | 'sandbox'; withPorts?: boolean } = {}) {
  const clock = new FakeClock(new Date('2026-12-10T10:00:00Z'));
  const store = new InMemorySalesInvoicingStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const crm = new FakeCrmLookup(new Set([BUYER]));
  const receivables = new FakeReceivables();
  const ksef = new FakeKsefInvoicePort();
  let n = 0;
  const svc = new SalesInvoicingService({
    clock,
    store,
    inbox,
    audit,
    crm,
    receivables,
    ...(opts.withPorts === false ? {} : { ksef }),
    ksefMode: opts.mode ?? 'draft',
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  });
  return { clock, store, inbox, audit, crm, receivables, ksef, svc };
}

describe('sales-invoicing: szkic i zatwierdzenie', () => {
  it('sumy: VAT liczony na pozycji, calkowite jednostki', () => {
    expect(computeTotals(LINES)).toEqual({ netMinor: 25_000, vatMinor: 4_600 + 400, grossMinor: 30_000 });
  });

  it('agent robi szkic i intencje do inboxu; bez numeru i bez naleznosci', async () => {
    const s = setup();
    const r = await s.svc.draftInvoice(DRAFT, AGENT);
    expect(r.created).toBe(true);
    expect(r.invoice).toMatchObject({ status: 'draft', number: null, grossMinor: 30_000, kind: 'invoice' });
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ type: INVOICE_ISSUE_INTENT, requiresContentPreview: true });
    expect(s.receivables.registered.size).toBe(0);
    expect(s.ksef.calls).toHaveLength(0);
  });

  it('idempotencja: ten sam klucz albo to samo zamowienie nie tworzy drugiego szkicu', async () => {
    const s = setup();
    const a = await s.svc.draftInvoice({ ...DRAFT, orderRef: 'ZAM-1' }, AGENT);
    const b = await s.svc.draftInvoice({ ...DRAFT, orderRef: 'ZAM-1' }, AGENT);
    const c = await s.svc.draftInvoice({ ...DRAFT, idempotencyKey: 'inny', orderRef: 'ZAM-1' }, AGENT);
    expect(b.created).toBe(false);
    expect(c.created).toBe(false);
    expect(c.invoice.id).toBe(a.invoice.id);
    expect(s.store.invoices.size).toBe(1);
    expect(s.inbox.items).toHaveLength(1);
  });

  it('walidacja: puste pozycje, zla ilosc, zla stawka, zle daty, nieznany nabywca, zero', async () => {
    const s = setup();
    const bad = async (p: Partial<typeof DRAFT> & { lines?: InvoiceLine[] }) => s.svc.draftInvoice({ ...DRAFT, ...p }, AGENT);
    await expect(bad({ lines: [] })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(bad({ lines: [{ ...LINES[0]!, quantity: 0 }] })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(bad({ lines: [{ ...LINES[0]!, quantity: 1.5 }] })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(bad({ lines: [{ ...LINES[0]!, vatPercent: 7 }] })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(bad({ lines: [{ ...LINES[0]!, unitNetMinor: -1 }] })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(bad({ lines: [{ ...LINES[0]!, description: '   ' }] })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(bad({ lines: [{ ...LINES[0]!, unitNetMinor: 0 }] })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(bad({ issueDate: '2026-02-30' })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(bad({ dueDate: '2026-12-01' })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(bad({ idempotencyKey: '' })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(bad({ buyerRef: '22222222-2222-4222-8222-222222222222' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(s.store.invoices.size).toBe(0);
  });

  it('zatwierdza tylko czlowiek inny niz autor; numer nadany dopiero wtedy, kolejne numery rosna', async () => {
    const s = setup();
    const a = await s.svc.draftInvoice(DRAFT, AGENT);
    await expect(s.svc.approve(a.invoice.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const own = await s.svc.draftInvoice({ ...DRAFT, idempotencyKey: 'k2' }, HUMAN_A);
    await expect(s.svc.approve(own.invoice.id, HUMAN_A)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const r1 = await s.svc.approve(a.invoice.id, HUMAN_A);
    expect(r1.invoice).toMatchObject({ status: 'approved', number: 'FV/2026/0001', approvedBy: HUMAN_A.id });
    const r2 = await s.svc.approve(own.invoice.id, HUMAN_B);
    expect(r2.invoice.number).toBe('FV/2026/0002');
    await expect(s.svc.approve(a.invoice.id, HUMAN_B)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.approve('brak', HUMAN_B)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('zatwierdzenie rejestruje naleznosc w windykacji dokladnie raz (powiazanie CRM i collections)', async () => {
    const s = setup();
    const a = await s.svc.draftInvoice(DRAFT, AGENT);
    const r = await s.svc.approve(a.invoice.id, HUMAN_A);
    expect(r.receivableId).not.toBeNull();
    expect(s.receivables.registered.get('FV/2026/0001')).toMatchObject({ debtorRef: BUYER, amountMinor: 30_000, dueDate: '2026-12-24' });
    expect(await s.svc.syncReceivable(a.invoice.id, HUMAN_A)).toBe(r.receivableId);
    expect(s.receivables.registered.size).toBe(1);
  });

  it('anulowanie: tylko czlowiek i tylko szkic; zatwierdzonej faktury nie anulujemy', async () => {
    const s = setup();
    const a = await s.svc.draftInvoice({ ...DRAFT, orderRef: 'ZAM-9' }, AGENT);
    await expect(s.svc.cancelDraft(a.invoice.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.cancelDraft(a.invoice.id, HUMAN_A)).status).toBe('cancelled');
    await expect(s.svc.approve(a.invoice.id, HUMAN_B)).rejects.toMatchObject({ code: 'CONFLICT' });
    const b = await s.svc.draftInvoice({ ...DRAFT, idempotencyKey: 'nowy', orderRef: 'ZAM-9' }, AGENT);
    expect(b.created).toBe(true);
    await s.svc.approve(b.invoice.id, HUMAN_A);
    await expect(s.svc.cancelDraft(b.invoice.id, HUMAN_A)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.cancelDraft('brak', HUMAN_A)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('sales-invoicing: korekta', () => {
  async function approved(s: ReturnType<typeof setup>) {
    const a = await s.svc.draftInvoice(DRAFT, AGENT);
    return (await s.svc.approve(a.invoice.id, HUMAN_A)).invoice;
  }
  const FIXED: InvoiceLine[] = [{ description: 'Usluga wdrozeniowa Lumera', quantity: 1, unitNetMinor: 10_000, vatPercent: 23 }];

  it('korekta liczy roznice (ujemna), wymaga zatwierdzenia i ma wlasny numer KOR', async () => {
    const s = setup();
    const orig = await approved(s);
    const c = await s.svc.draftCorrection({ correctsId: orig.id, lines: FIXED, issueDate: '2026-12-11', dueDate: '2026-12-25', idempotencyKey: 'kor-1' }, AGENT);
    expect(c.invoice).toMatchObject({ kind: 'correction', status: 'draft', correctsId: orig.id, deltaMinor: 12_300 - 30_000 });
    expect(s.inbox.items.at(-1)).toMatchObject({ type: INVOICE_CORRECTION_INTENT });
    await expect(s.svc.approve(c.invoice.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const ok = await s.svc.approve(c.invoice.id, HUMAN_B);
    expect(ok.invoice.number).toBe('KOR/2026/0001');
    expect(ok.receivableId).toBeNull();
    expect(s.receivables.registered.size).toBe(1);
  });

  it('korekta: tylko zatwierdzonej faktury pierwotnej, bez zmian i korekta korekty to blad, idempotentna', async () => {
    const s = setup();
    const draft = await s.svc.draftInvoice(DRAFT, AGENT);
    const mk = (id: string, key = 'k') => ({ correctsId: id, lines: FIXED, issueDate: '2026-12-11', dueDate: '2026-12-25', idempotencyKey: key });
    await expect(s.svc.draftCorrection(mk(draft.invoice.id), AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.draftCorrection(mk('brak'), AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const orig = (await s.svc.approve(draft.invoice.id, HUMAN_A)).invoice;
    await expect(s.svc.draftCorrection({ ...mk(orig.id), lines: LINES }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    const c1 = await s.svc.draftCorrection(mk(orig.id, 'a'), AGENT);
    const c2 = await s.svc.draftCorrection(mk(orig.id, 'a'), AGENT);
    expect(c2.created).toBe(false);
    expect(c2.invoice.id).toBe(c1.invoice.id);
    const corr = (await s.svc.approve(c1.invoice.id, HUMAN_B)).invoice;
    await expect(s.svc.draftCorrection(mk(corr.id, 'b'), AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('kolejna korekta liczona wzgledem stanu po poprzedniej zatwierdzonej', async () => {
    const s = setup();
    const orig = await approved(s);
    const c1 = await s.svc.draftCorrection({ correctsId: orig.id, lines: FIXED, issueDate: '2026-12-11', dueDate: '2026-12-25', idempotencyKey: 'a' }, AGENT);
    await s.svc.approve(c1.invoice.id, HUMAN_B);
    const zero: InvoiceLine[] = [{ description: 'Usluga wdrozeniowa Lumera', quantity: 1, unitNetMinor: 0, vatPercent: 23 }];
    const c2 = await s.svc.draftCorrection({ correctsId: orig.id, lines: zero, issueDate: '2026-12-12', dueDate: '2026-12-26', idempotencyKey: 'b' }, AGENT);
    expect(c2.invoice.deltaMinor).toBe(0 - 12_300);
  });
});

describe('sales-invoicing: KSeF (tylko draft/sandbox, po zatwierdzeniu)', () => {
  it('tryb draft: paczka przygotowana, konektor nie jest wolany', async () => {
    const s = setup({ mode: 'draft' });
    const a = await s.svc.draftInvoice(DRAFT, AGENT);
    await expect(s.svc.dispatchToKsef(a.invoice.id, HUMAN_A)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.approve(a.invoice.id, HUMAN_A);
    await expect(s.svc.dispatchToKsef(a.invoice.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const r = await s.svc.dispatchToKsef(a.invoice.id, HUMAN_B);
    expect(r.dispatch).toMatchObject({ mode: 'draft', status: 'prepared', ksefRef: null });
    expect(r.dispatch.payloadSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(s.ksef.calls).toHaveLength(0);
  });

  it('tryb sandbox: wysylka z approvedBy, idempotentna, blad = UPSTREAM bez zapisu', async () => {
    const s = setup({ mode: 'sandbox' });
    const a = await s.svc.draftInvoice(DRAFT, AGENT);
    await s.svc.approve(a.invoice.id, HUMAN_A);
    s.ksef.failNext = true;
    await expect(s.svc.dispatchToKsef(a.invoice.id, HUMAN_B)).rejects.toMatchObject({ code: 'UPSTREAM' });
    expect(s.store.dispatches.size).toBe(0);
    const r = await s.svc.dispatchToKsef(a.invoice.id, HUMAN_B);
    expect(r.dispatch).toMatchObject({ mode: 'sandbox', status: 'submitted', ksefRef: `SANDBOX-${a.invoice.id}` });
    expect(s.ksef.calls[0]).toMatchObject({ invoiceRef: a.invoice.id, approvedBy: HUMAN_A.id });
    const again = await s.svc.dispatchToKsef(a.invoice.id, HUMAN_B);
    expect(again.created).toBe(false);
    expect(s.ksef.calls).toHaveLength(1);
  });

  it('sandbox bez konektora = CONFLICT; korekta wymaga wczesniej wyslanej faktury pierwotnej', async () => {
    const noPort = setup({ mode: 'sandbox', withPorts: false });
    const a0 = await noPort.svc.draftInvoice(DRAFT, AGENT);
    await noPort.svc.approve(a0.invoice.id, HUMAN_A);
    await expect(noPort.svc.dispatchToKsef(a0.invoice.id, HUMAN_B)).rejects.toMatchObject({ code: 'CONFLICT' });

    const s = setup({ mode: 'sandbox' });
    const a = await s.svc.draftInvoice(DRAFT, AGENT);
    await s.svc.approve(a.invoice.id, HUMAN_A);
    const c = await s.svc.draftCorrection({ correctsId: a.invoice.id, lines: [{ description: 'Usluga', quantity: 1, unitNetMinor: 1, vatPercent: 0 }], issueDate: '2026-12-11', dueDate: '2026-12-12', idempotencyKey: 'c' }, AGENT);
    await s.svc.approve(c.invoice.id, HUMAN_B);
    await expect(s.svc.dispatchToKsef(c.invoice.id, HUMAN_A)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.dispatchToKsef(a.invoice.id, HUMAN_A);
    await s.svc.dispatchToKsef(c.invoice.id, HUMAN_A);
    expect(s.ksef.calls[1]).toMatchObject({ corrects: a.invoice.id });
  });

  it('tryb produkcyjny nie istnieje: nieznany tryb spada do draft', () => {
    expect(parseKsefMode({})).toBe('draft');
    expect(parseKsefMode({ SALES_INVOICING_KSEF_MODE: 'production' })).toBe('draft');
    expect(parseKsefMode({ SALES_INVOICING_KSEF_MODE: 'sandbox' })).toBe('sandbox');
  });
});

describe('sales-invoicing: trasy', () => {
  async function app(role: SalesInvoicingIdentity['role'] | null, enabled = true) {
    const s = setup();
    const a = Fastify();
    registerSalesInvoicingRoutes(a, { ...(enabled ? { service: s.svc } : {}), authenticate: async () => (role ? { id: HUMAN_B.id, role } : undefined) });
    return { a, s };
  }
  const body = { buyerRef: BUYER, lines: LINES, issueDate: '2026-12-10', dueDate: '2026-12-24', idempotencyKey: 'r1' };

  it('401 bez uwierzytelnienia, 403 dla viewer/compliance, 409 gdy modul wylaczony', async () => {
    expect((await (await app(null)).a.inject({ method: 'POST', url: '/api/v1/sales-invoicing/invoices', payload: body })).statusCode).toBe(401);
    for (const r of ['viewer', 'compliance'] as const) {
      expect((await (await app(r)).a.inject({ method: 'POST', url: '/api/v1/sales-invoicing/invoices/approve', payload: { invoiceId: 'x' } })).statusCode).toBe(403);
    }
    expect((await (await app('admin', false)).a.inject({ method: 'POST', url: '/api/v1/sales-invoicing/invoices', payload: body })).statusCode).toBe(409);
  });

  it('approver: szkic, zatwierdzenie (autor=ten sam czlowiek = 403), pobranie, zly VAT = 400', async () => {
    const { a } = await app('approver');
    const d = await a.inject({ method: 'POST', url: '/api/v1/sales-invoicing/invoices', payload: body });
    expect(d.statusCode).toBe(200);
    const id = (d.json() as { invoice: { id: string } }).invoice.id;
    expect((await a.inject({ method: 'POST', url: '/api/v1/sales-invoicing/invoices/approve', payload: { invoiceId: id } })).statusCode).toBe(403);
    expect((await a.inject({ method: 'GET', url: `/api/v1/sales-invoicing/invoices/${id}` })).statusCode).toBe(200);
    expect((await a.inject({ method: 'GET', url: '/api/v1/sales-invoicing/invoices/brak' })).statusCode).toBe(404);
    const bad = await a.inject({ method: 'POST', url: '/api/v1/sales-invoicing/invoices', payload: { ...body, idempotencyKey: 'r2', lines: [{ ...LINES[0], vatPercent: 99 }] } });
    expect(bad.statusCode).toBe(400);
  });
});

describe('sales-invoicing: wire i definicje', () => {
  it('domyslnie wylaczony, wlaczany SALES_INVOICING_ENABLED=1', () => {
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date('2026-12-10T10:00:00Z')), inbox: new FakeInboxSink(), audit: new FakeAuditSink() };
    expect(isSalesInvoicingEnabled({})).toBe(false);
    expect(createSalesInvoicing({ ...base, env: {} })).toBeUndefined();
    expect(createSalesInvoicing({ ...base, env: { SALES_INVOICING_ENABLED: '1' } })?.service).toBeInstanceOf(SalesInvoicingService);
  });

  it('proces ma dokladnie jeden krok approval na intent.sales_invoicing.issue; agent tylko z allowlisty narzedzi', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/order-to-cash.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval')).toEqual([{ id: 'approval', kind: 'approval', zone: 'critical', intent_type: INVOICE_ISSUE_INTENT }]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric'];
    const a = parse(readFileSync(resolve(ROOT, 'agents/sales/invoice-drafter.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
    for (const t of a.tools) expect(allow).toContain(t);
  });

  it('blad ma kod i jest instancja SalesInvoicingError', async () => {
    const s = setup();
    await expect(s.svc.approve('x', HUMAN_A)).rejects.toBeInstanceOf(SalesInvoicingError);
  });
});
