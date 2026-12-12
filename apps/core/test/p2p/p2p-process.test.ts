import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { InMemoryProcessStore } from '../../src/process/engine.js';
import { InMemoryKillSwitchStore } from '../../src/safety/kill-switch.js';
import { InMemoryCounterpartyStore } from '../../src/p2p/counterparty-store.js';
import { DEFAULT_PAYMENT_SETTINGS } from '../../src/p2p/payment-settings.js';
import { InMemoryMatchStore } from '../../src/p2p/match-store.js';
import { parseTolerancesConfig, type MatchInput } from '../../src/p2p/match3way.js';
import type { InvoiceRecord } from '../../src/p2p/ingest/repo.js';
import { loadP2pSpec, toProcessDefinition, parseP2pAgent } from '../../src/p2p/process-spec.js';
import {
  AgentPublishDenied,
  InMemoryPaymentDraftPort,
  InMemoryRunLedger,
  P2pOrchestrator,
  RecordingStepPublisher,
  RoutineBatcher,
} from '../../src/p2p/orchestrator.js';
import { canon, DOC } from './helpers.js';

const ROOT = resolve(__dirname, '../../../..');
const spec = loadP2pSpec(ROOT);
const tolerances = parseTolerancesConfig({ version: 't1', categories: { default: { qty_pct_bp: 0, price_pct_bp: 0, amount_abs_minor: 0 } } });

function rec(over: Partial<InvoiceRecord> = {}, inv: Parameters<typeof canon>[0] = {}): InvoiceRecord {
  return { id: 'inv-1', dedupKey: 'k1', taint: 'internal', status: 'ingested', correctsId: null, invoice: canon({ nip: '5260250995', grossMinor: 2_000_000, ...inv }), documents: [DOC], ...over };
}

const okMatch: MatchInput = {
  invoice: { currency: 'PLN', netMinor: 100, lines: [{ sku: 'A', qty: '1', unit: 'szt', unitPriceMinor: 100 }] },
  po: { poNumber: 'PO1', supplierNipHash: null, currency: 'PLN', lines: [{ sku: 'A', qty: '1', unit: 'szt', unitPriceMinor: 100 }] },
  receipts: [{ poNumber: 'PO1', lines: [{ sku: 'A', qty: '1', unit: 'szt' }] }],
};

function setup(over: { whitelist?: () => Promise<boolean>; match?: MatchInput; ledger?: InMemoryRunLedger; store?: InMemoryProcessStore; drafts?: InMemoryPaymentDraftPort; inbox?: FakeInboxSink } = {}) {
  const def = toProcessDefinition(spec.process);
  const store = over.store ?? new InMemoryProcessStore([def]);
  const inbox = over.inbox ?? new FakeInboxSink();
  const publisher = new RecordingStepPublisher();
  const drafts = over.drafts ?? new InMemoryPaymentDraftPort();
  const ledger = over.ledger ?? new InMemoryRunLedger();
  const matchStore = new InMemoryMatchStore();
  const orch = new P2pOrchestrator({
    definition: def,
    processStore: store,
    ledger,
    publisher,
    inbox,
    vendor: {
      whitelist: { checkAccount: over.whitelist ?? (async () => true) },
      vies: { check: async () => ({ valid: true, name: 'X' }) },
      gus: { byNip: async () => ({ name: 'Firma', status: 'active' }) },
      store: new InMemoryCounterpartyStore(),
      killSwitch: new InMemoryKillSwitchStore(),
      settings: DEFAULT_PAYMENT_SETTINGS,
      mpp: { version: 't', review_by: '2099-01-01', threshold_minor: 1_500_000, gtu_codes: ['GTU_01'] },
      now: () => new Date('2026-12-01T10:00:00Z'),
      timeoutMs: 50,
    },
    matchStore,
    tolerances,
    drafts,
    loadMatchInput: async () => over.match ?? okMatch,
    accountOf: () => '61109010140000071219812874',
  });
  return { orch, store, inbox, publisher, drafts, ledger, matchStore };
}

describe('definicje procesu P2P (yaml)', () => {
  it('proces ma 5 krokow, agenci maja max_autonomy 1 i skill_version_ids', () => {
    expect(spec.process.steps.map((s) => s.id)).toEqual(['ingest', 'verify_counterparty', 'match', 'propose_payment_draft', 'approval']);
    expect(spec.agents).toHaveLength(4);
    for (const a of spec.agents) {
      expect(a.max_autonomy).toBe(1);
      expect(a.skill_version_ids.length).toBeGreaterThan(0);
    }
    expect(toProcessDefinition(spec.process).dsl.steps).toHaveLength(4);
  });
  it('manifest z nieznanym polem lub autonomia 2 jest odrzucony', () => {
    const bad = `api_version: v1alpha1\nname: p2p-x\nrole: r\nmax_autonomy: 2\nskill_version_ids: [00000000-0000-4000-8000-0000000000b1]\ntools: [query_domain]\napproval: {payment_threshold_minor: 0}\ninbox_zones: {untrusted: attention, routine: routine}\n`;
    expect(() => parseP2pAgent(bad)).toThrow();
    expect(() => parseP2pAgent(bad.replace('max_autonomy: 2', 'max_autonomy: 1') + 'execute_safe_sql: true\n')).toThrow();
  });
});

describe('orkiestracja P2P', () => {
  it('faktura trafia do szkicu platnosci z dokladnie jedna decyzja czlowieka', async () => {
    const { orch, inbox, drafts, publisher } = setup();
    const r = await orch.run(rec(), 'ev-1', 'corr-1');
    expect(r).toMatchObject({ status: 'draft_proposed', zone: 'critical' });
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0]).toMatchObject({ type: 'intent.payment.draft', agentId: 'p2p-drafter' });
    expect(drafts.drafts.size).toBe(1);
    expect(publisher.published.map((p) => p.payload.step)).toEqual(['ingest', 'verify_counterparty', 'match', 'propose_payment_draft']);
    expect(publisher.published.every((p) => p.subject === 'evt.task.step')).toBe(true);
  });

  it('taint untrusted: pozycja z podgladem tresci', async () => {
    const { orch, inbox } = setup();
    await orch.run(rec({ taint: 'untrusted' }), 'ev-2', 'c');
    expect(inbox.items[0]).toMatchObject({ requiresContentPreview: true, taint: 'untrusted' });
  });

  it('agent publikujacy cmd.* jest odrzucony', async () => {
    const { orch, publisher } = setup();
    await expect(orch.agentPublish('cmd.payments.execute', { x: 1 })).rejects.toBeInstanceOf(AgentPublishDenied);
    expect(publisher.published).toHaveLength(0);
    await expect(orch.agentPublish('evt.task.step', { ok: 1 })).resolves.toBeUndefined();
  });

  it('awaria bialej listy daje Wymaga uwagi, bez szkicu', async () => {
    const { orch, inbox, drafts } = setup({ whitelist: async () => { throw new Error('503'); } });
    const r = await orch.run(rec(), 'ev-3', 'c');
    expect(r).toMatchObject({ status: 'needs_attention', reasons: ['WHITELIST_UNAVAILABLE'], zone: 'attention', draftId: null });
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0]).toMatchObject({ type: 'intent.p2p.needs_attention', requiresContentPreview: true });
    expect(drafts.drafts.size).toBe(0);
  });

  it('niezgodnosc 3-way: Wymaga uwagi, bez szkicu', async () => {
    const bad: MatchInput = { ...okMatch, receipts: [] };
    const { orch, drafts, matchStore } = setup({ match: bad });
    const r = await orch.run(rec(), 'ev-4', 'c');
    expect(r.status).toBe('needs_attention');
    expect(drafts.drafts.size).toBe(0);
    expect(matchStore.records.size).toBe(1);
  });

  it('redelivery tego samego zdarzenia nie dubluje szkicu ani pozycji inboxu', async () => {
    const s = setup();
    await s.orch.run(rec(), 'ev-5', 'c');
    const again = await s.orch.run(rec(), 'ev-5', 'c');
    expect(again.status).toBe('duplicate');
    expect(s.inbox.items).toHaveLength(1);
    expect(s.drafts.drafts.size).toBe(1);
    expect(s.store.instances).toHaveLength(1);
  });

  it('restart w trakcie (awaria po szkicu, przed inboxem) wznawia bez straty i duplikatu', async () => {
    const ledger = new InMemoryRunLedger();
    const store = new InMemoryProcessStore([toProcessDefinition(spec.process)]);
    const drafts = new InMemoryPaymentDraftPort();
    const inbox = new FakeInboxSink();
    let boom = true;
    const flaky = { enqueue: async (i: Parameters<FakeInboxSink['enqueue']>[0]) => { if (boom) { boom = false; throw new Error('crash'); } await inbox.enqueue(i); } };
    const first = setup({ ledger, store, drafts, inbox: flaky as unknown as FakeInboxSink });
    await expect(first.orch.run(rec(), 'ev-6', 'c')).rejects.toThrow('crash');
    expect(inbox.items).toHaveLength(0);
    const second = setup({ ledger, store, drafts, inbox });
    const r = await second.orch.run(rec(), 'ev-6', 'c');
    expect(r.status).toBe('draft_proposed');
    expect(inbox.items).toHaveLength(1);
    expect(drafts.drafts.size).toBe(1);
    expect(store.instances).toHaveLength(1);
  });
});

describe('paczkowanie rutyny', () => {
  const routine = (taint: 'trusted' | 'internal' | 'untrusted') => ({ intentId: `i-${taint}`, agentId: 'a', type: 'intent.note.add', requiresContentPreview: false, taint });
  it('tylko zerowy taint (trusted) jest paczkowany', async () => {
    const sink = new FakeInboxSink();
    const b = new RoutineBatcher(sink);
    expect(await b.add(routine('trusted'))).toBe('batched');
    expect(await b.add(routine('internal'))).toBe('sent');
    expect(await b.add(routine('untrusted'))).toBe('sent');
    expect(sink.items).toHaveLength(2);
    expect(b.pending).toBe(1);
    expect(await b.flush()).toBe(1);
    expect(sink.items).toHaveLength(3);
  });
  it('pozycja krytyczna nigdy nie jest paczkowana', async () => {
    const sink = new FakeInboxSink();
    const b = new RoutineBatcher(sink);
    expect(await b.add({ intentId: 'p', agentId: 'a', type: 'intent.payment.draft', requiresContentPreview: false, taint: 'trusted' })).toBe('sent');
  });
});
