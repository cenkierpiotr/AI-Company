import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { parseEnvelope, type Envelope } from '@acos/contracts';
import { InMemoryCollectionsStore } from '../../src/collections/store.js';
import { CollectionsService } from '../../src/collections/service.js';
import { InMemoryCrmStore } from '../../src/crm/store.js';
import { CrmService, FakeMailDraftPort } from '../../src/crm/service.js';
import { createDashboardSources } from '../../src/dashboard/sources.js';
import { LedgerService, type LedgerActor } from '../../src/ledger/service.js';
import { InMemoryLedgerStore } from '../../src/ledger/store.js';
import { InMemoryProcessStore, ProcessEngine } from '../../src/process/engine.js';
import { ProcessEventConsumer, type EventMsg, type EventSource } from '../../src/process/event-consumer.js';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { CollectionsReceivablesAdapter, CrmCompanyLookup } from '../../src/sales-invoicing/adapters.js';
import { FakeKsefInvoicePort } from '../../src/sales-invoicing/ports.js';
import { SalesInvoicingService } from '../../src/sales-invoicing/service.js';
import { InMemorySalesInvoicingStore } from '../../src/sales-invoicing/store.js';
import { EVT_LEAD_RECEIVED, EVT_ORDER_PLACED, SalesToCashSlice, isSalesToCashEnabled } from '../../src/sales-to-cash/index.js';

const H1: LedgerActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const H2 = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a2' } as const;

const envelope = (type: string, payload: Record<string, unknown>): Envelope =>
  parseEnvelope({
    id: `urn:uuid:${randomUUID()}`,
    instance: 'acme',
    spec_version: '1.0',
    schema_version: '1.0.0',
    type,
    source: 'web:form',
    actor: { kind: 'system', id: 'ingest' },
    intent_id: `urn:uuid:${randomUUID()}`,
    causation_depth: 0,
    correlation_id: `urn:uuid:${randomUUID()}`,
    causation_id: `urn:uuid:${randomUUID()}`,
    idempotency_key: `k-${randomUUID()}`,
    ts: '2026-12-10T10:00:00.000Z',
    taint: { level: 'untrusted', sources: ['web:form'] },
    payload,
  });

async function setup() {
  const clock = new FakeClock(new Date('2026-12-10T10:00:00Z'));
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  let n = 0;
  const newId = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const crm = new CrmService({ store: new InMemoryCrmStore(), clock, inbox, audit, mail: new FakeMailDraftPort() });
  const collections = new CollectionsService({ store: new InMemoryCollectionsStore(), inbox, audit, clock, newId });
  const invoicing = new SalesInvoicingService({
    clock,
    store: new InMemorySalesInvoicingStore(),
    inbox,
    audit,
    crm: new CrmCompanyLookup(crm),
    receivables: new CollectionsReceivablesAdapter(collections),
    ksef: new FakeKsefInvoicePort(),
    newId,
  });
  const ledgerStore = new InMemoryLedgerStore();
  const ledger = new LedgerService({ clock, store: ledgerStore, inbox, audit, newId });
  await ledger.seedChart(H1);
  await ledger.openPeriod('2026-12', H1);
  const slice = new SalesToCashSlice({ crm, invoicing, ledger });
  return { clock, inbox, crm, collections, invoicing, ledger, ledgerStore, slice };
}

const LEAD = { leadRef: 'L-1', companyName: 'Lumera Sp. z o.o.', nip: '526-025-09-95', subjectId: 'subj-1', piiRef: 'pii-1' };
const LINES = [{ description: 'Wdrozenie', quantity: 2, unitNetMinor: 10_000, vatPercent: 23 }];

describe('plaster sprzedaz -> gotowka (E2E, in-memory, tryb draft)', () => {
  it('lead -> oferta (szkic) -> decyzja czlowieka -> zamowienie -> szkic faktury -> szkic wpisu ksiegowego', async () => {
    const s = await setup();

    const lead = await s.slice.handle(envelope(EVT_LEAD_RECEIVED, LEAD));
    expect(lead.status).toBe('offer_drafted');
    if (lead.status !== 'offer_drafted') throw new Error('oczekiwano oferty');
    expect(s.inbox.items.some((i) => i.type === 'intent.offer.send')).toBe(true);

    // zamowienie przed decyzja czlowieka jest zablokowane (nic nie powstaje)
    const early = envelope(EVT_ORDER_PLACED, { orderRef: 'O-1', companyId: (await s.crm.getDeal(lead.dealId))!.companyId, dealId: lead.dealId, lines: LINES, issueDate: '2026-12-10', dueDate: '2026-12-24' });
    expect((await s.slice.handle(early)).status).toBe('blocked');
    expect(s.ledgerStore.entries.size).toBe(0);

    // czlowiek zatwierdza oferte (wymaga zgody sales)
    const deal = (await s.crm.getDeal(lead.dealId))!;
    await s.crm.recordConsent(deal.contactId, 'sales', true);
    await s.crm.decideOffer(lead.offerId, H2, true);

    const r = await s.slice.handle(early);
    expect(r.status).toBe('invoice_and_ledger_drafted');
    if (r.status !== 'invoice_and_ledger_drafted') throw new Error('oczekiwano faktury');
    expect(r.invoiceCreated && r.entryCreated).toBe(true);

    const invoice = await s.invoicing.draftInvoice({ buyerRef: deal.companyId, dealRef: lead.dealId, orderRef: 'O-1', lines: LINES, issueDate: '2026-12-10', dueDate: '2026-12-24', idempotencyKey: 'order:O-1' }, { kind: 'system', id: 'sales-to-cash' });
    expect(invoice.created).toBe(false);
    expect(invoice.invoice.status).toBe('draft');
    expect(invoice.invoice.id).toBe(r.invoiceId);

    const entry = s.ledgerStore.entries.get(r.entryId)!;
    expect(entry.status).toBe('draft');
    expect(entry.sourceRef).toBe(`fv:${r.invoiceId}`);
    const sum = (side: 'debit' | 'credit') => entry.lines.filter((l) => l.side === side).reduce((a, l) => a + l.amountMinor, 0);
    expect(sum('debit')).toBe(24_600);
    expect(sum('credit')).toBe(24_600);
    expect(entry.lines.find((l) => l.accountCode === '700')?.amountMinor).toBe(20_000);
    expect(entry.lines.find((l) => l.accountCode === '222')?.amountMinor).toBe(4_600);

    // powtorzenie zdarzenia nie dubluje faktury ani wpisu
    const again = await s.slice.handle(early);
    expect(again).toMatchObject({ status: 'invoice_and_ledger_drafted', invoiceCreated: false, entryCreated: false });
    expect(s.ledgerStore.entries.size).toBe(1);

    // zatwierdzenie faktury przez czlowieka rejestruje realna naleznosc (nie FakeReceivables)
    const approved = await s.invoicing.approve(r.invoiceId, H2);
    expect(approved.receivableId).not.toBeNull();
    const src = createDashboardSources({ ledger: s.ledger, collections: s.collections });
    expect(await src.receivables!('2026-12-10')).toEqual({ openCount: 1, openMinor: 24_600, overdueCount: 0 });
    // szkic wpisu nie liczy sie do przychodu na Pulpicie (tylko zaksiegowane)
    expect(await src.revenueMinor!('2026-12')).toBe(0);
  });

  it('niepoprawne ladunki i obce zdarzenia sa ignorowane bez skutkow', async () => {
    const s = await setup();
    expect((await s.slice.handle(envelope(EVT_LEAD_RECEIVED, { x: 1 }))).status).toBe('invalid');
    expect((await s.slice.handle(envelope(EVT_ORDER_PLACED, { orderRef: 'O' }))).status).toBe('invalid');
    expect((await s.slice.handle(envelope('evt.other.thing', {}))).status).toBe('ignored');
    expect(s.ledgerStore.entries.size).toBe(0);
  });

  it('flaga domyslnie wylaczona', () => {
    expect(isSalesToCashEnabled({})).toBe(false);
    expect(isSalesToCashEnabled({ ACOS_SALES_TO_CASH_ENABLED: 'true' })).toBe(false);
    expect(isSalesToCashEnabled({ ACOS_SALES_TO_CASH_ENABLED: '1' })).toBe(true);
  });
});

describe('konsument zdarzen -> silnik procesow + plaster', () => {
  function fakeMsg(env: Envelope, subject: string) {
    const calls: string[] = [];
    const msg: EventMsg = {
      subject,
      data: new TextEncoder().encode(JSON.stringify(env)),
      redeliveryCount: 0,
      ack: () => calls.push('ack'),
      nak: () => calls.push('nak'),
      term: () => calls.push('term'),
    };
    return { msg, calls };
  }
  const logger = { warn: () => undefined, error: () => undefined };

  it('zdarzenie evt.lead.received przechodzi przez silnik i plaster, wiadomosc ack', async () => {
    const s = await setup();
    const engine = new ProcessEngine({ store: new InMemoryProcessStore([]), inbox: s.inbox, clock: s.clock });
    const source: EventSource = { messages: async function* () {}, stop: async () => undefined };
    const consumer = new ProcessEventConsumer({ source, engine, logger, onEvent: s.slice.onEvent });
    const { msg, calls } = fakeMsg(envelope(EVT_LEAD_RECEIVED, LEAD), 'evt.lead.received');
    await consumer.handleMessage(msg);
    expect(calls).toEqual(['ack']);
    expect(s.inbox.items.some((i) => i.type === 'intent.offer.send')).toBe(true);
  });

  it('blad plastra daje nak (ponowienie), zly temat i zla koperta daja term', async () => {
    const s = await setup();
    const engine = new ProcessEngine({ store: new InMemoryProcessStore([]), inbox: s.inbox, clock: s.clock });
    const source: EventSource = { messages: async function* () {}, stop: async () => undefined };
    const consumer = new ProcessEventConsumer({
      source,
      engine,
      logger,
      onEvent: async () => {
        throw new Error('chwilowa awaria');
      },
    });
    const a = fakeMsg(envelope(EVT_LEAD_RECEIVED, LEAD), 'evt.lead.received');
    await consumer.handleMessage(a.msg);
    expect(a.calls).toEqual(['nak']);
    const b = fakeMsg(envelope(EVT_LEAD_RECEIVED, LEAD), 'cmd.something');
    await consumer.handleMessage(b.msg);
    expect(b.calls).toEqual(['term']);
    const c = fakeMsg(envelope(EVT_LEAD_RECEIVED, LEAD), 'evt.lead.received');
    c.msg.data = new TextEncoder().encode('{nie json');
    await consumer.handleMessage(c.msg);
    expect(c.calls).toEqual(['term']);
  });
});
