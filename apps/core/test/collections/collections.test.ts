import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { CollectionsService } from '../../src/collections/service.js';
import { InMemoryCollectionsStore } from '../../src/collections/store.js';
import { wireCollections, isBankExecEnabled, isCollectionsEnabled } from '../../src/collections/wire.js';
import { INTENT_DUNNING_SEND, INTENT_SETTLEMENT_APPROVE } from '../../src/collections/types.js';

const CID = '33333333-3333-4333-8333-333333333333';
const ROOT = resolve(__dirname, '../../../..');

function setup(now = '2026-12-20T10:00:00Z') {
  const store = new InMemoryCollectionsStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const clock = new FakeClock(new Date(now));
  let n = 0;
  const svc = new CollectionsService({ store, inbox, audit, clock, newId: () => `id-${++n}` });
  return { store, inbox, audit, clock, svc };
}
const INV = { debtorRef: 'dluznik:lumera-a', invoiceNumber: 'FV/2026/12/001', amountMinor: 1000, dueDate: '2026-12-01' };

describe('windykacja: lista i kroki', () => {
  it('listOverdue zwraca tylko nierozliczone po terminie', async () => {
    const { svc } = setup();
    await svc.addReceivable(INV);
    await svc.addReceivable({ ...INV, invoiceNumber: 'FV/2026/12/002', dueDate: '2027-01-01' });
    const od = await svc.listOverdue('2026-12-20');
    expect(od.map((r) => r.invoiceNumber)).toEqual(['FV/2026/12/001']);
    expect(od[0]?.daysOverdue).toBe(19);
  });

  it('scheduleDunning tworzy szkic i pozycje inboxu, nigdy wysyłki; kolejny krok po poprzednim; idempotentny', async () => {
    const { svc, inbox, store } = setup();
    const r = (await svc.addReceivable(INV))!;
    const a = await svc.scheduleDunning(r.id, CID);
    expect(a).toMatchObject({ ok: true, status: 'drafted' });
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0]?.type).toBe(INTENT_DUNNING_SEND);
    expect(inbox.items[0]?.requiresContentPreview).toBe(true);
    const b = await svc.scheduleDunning(r.id, CID);
    expect(b).toMatchObject({ ok: true, status: 'drafted' });
    const c = await svc.scheduleDunning(r.id, CID);
    expect(c).toMatchObject({ ok: true, status: 'drafted' });
    const d = await svc.scheduleDunning(r.id, CID);
    expect(d).toMatchObject({ ok: true, status: 'already_drafted' });
    expect([...store.drafts.values()].map((x) => x.step).sort()).toEqual(['demand', 'polite', 'reminder']);
    expect([...store.drafts.values()].every((x) => x.status === 'draft')).toBe(true);
  });

  it('przed terminem brak kroku', async () => {
    const { svc } = setup();
    const r = (await svc.addReceivable({ ...INV, dueDate: '2027-01-01' }))!;
    expect(await svc.scheduleDunning(r.id, CID)).toMatchObject({ ok: true, status: 'none' });
  });
});

describe('windykacja: wpłaty', () => {
  it('wpłata dopasowana, ale nierozliczona zatrzymuje windykację', async () => {
    const { svc, inbox } = setup();
    const r = (await svc.addReceivable(INV))!;
    expect(await svc.matchIncoming({ id: 'tx-1', reference: 'przelew za FV/2026/12/001', amountMinor: 1000 })).toMatchObject({ status: 'matched', receivableId: r.id });
    expect(await svc.scheduleDunning(r.id, CID)).toMatchObject({ ok: true, status: 'held' });
    expect(inbox.items).toHaveLength(0);
  });

  it('applyPayment zamyka należność, anuluje szkice, jest idempotentne', async () => {
    const { svc, store } = setup();
    const r = (await svc.addReceivable(INV))!;
    await svc.scheduleDunning(r.id, CID);
    await svc.matchIncoming({ id: 'tx-1', reference: 'FV/2026/12/001', amountMinor: 1000 });
    expect(await svc.applyPayment('tx-1', CID)).toMatchObject({ ok: true, balanceMinor: 0, status: 'settled' });
    expect(await svc.applyPayment('tx-1', CID)).toMatchObject({ ok: true, balanceMinor: 0 });
    expect([...store.drafts.values()].every((d) => d.status === 'cancelled')).toBe(true);
    expect(await svc.scheduleDunning(r.id, CID)).toMatchObject({ ok: true, status: 'settled' });
  });

  it('ta sama transakcja dwa razy nie obniża salda drugi raz', async () => {
    const { svc, store } = setup();
    const r = (await svc.addReceivable(INV))!;
    await svc.matchIncoming({ id: 'tx-1', reference: 'FV/2026/12/001', amountMinor: 400 });
    expect(await svc.matchIncoming({ id: 'tx-1', reference: 'FV/2026/12/001', amountMinor: 400 })).toMatchObject({ status: 'duplicate' });
    await svc.applyPayment('tx-1', CID);
    await svc.applyPayment('tx-1', CID);
    expect(store.receivables.get(r.id)?.balanceMinor).toBe(600);
  });

  it('wpłata bez dopasowania trafia do inboxu jako niedopasowana', async () => {
    const { svc, inbox } = setup();
    await svc.addReceivable(INV);
    expect(await svc.matchIncoming({ id: 'tx-9', reference: 'nieznany tytul', amountMinor: 5 })).toMatchObject({ status: 'unmatched', receivableId: null });
    expect(inbox.items[0]?.type).toBe('collections.unmatched_payment');
  });
});

describe('windykacja: ugoda', () => {
  const inst = [{ dueDate: '2027-01-15', amountMinor: 500 }, { dueDate: '2027-02-15', amountMinor: 500 }];

  it('ugoda bez approval nie zmienia salda ani statusu', async () => {
    const { svc, store, inbox } = setup();
    const r = (await svc.addReceivable(INV))!;
    const out = await svc.proposeSettlement({ id: 'agent-settle', kind: 'agent' }, r.id, inst, CID);
    expect(out.ok).toBe(true);
    expect(store.receivables.get(r.id)).toMatchObject({ balanceMinor: 1000, status: 'open' });
    expect(inbox.items.at(-1)?.type).toBe(INTENT_SETTLEMENT_APPROVE);
  });

  it('agent nie może zatwierdzić ugody (FORBIDDEN + audyt), saldo bez zmian', async () => {
    const { svc, store, audit } = setup();
    const r = (await svc.addReceivable(INV))!;
    const p = await svc.proposeSettlement({ id: 'agent-settle', kind: 'agent' }, r.id, inst, CID);
    if (!p.ok) throw new Error('propose');
    const out = await svc.decideSettlement({ id: 'agent-settle', kind: 'agent' }, p.settlement.id, 'approve', CID);
    expect(out).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(store.settlements.get(p.settlement.id)?.status).toBe('proposed');
    expect(audit.entries.some((e) => e.action === 'collections.settlement_denied')).toBe(true);
  });

  it('wnioskodawca nie zatwierdza własnej ugody, inny człowiek tak', async () => {
    const { svc, store } = setup();
    const r = (await svc.addReceivable(INV))!;
    const p = await svc.proposeSettlement({ id: 'ola', kind: 'human' }, r.id, inst, CID);
    if (!p.ok) throw new Error('propose');
    expect(await svc.decideSettlement({ id: 'ola', kind: 'human' }, p.settlement.id, 'approve', CID)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await svc.decideSettlement({ id: 'adam', kind: 'human' }, p.settlement.id, 'approve', CID)).toMatchObject({ ok: true });
    expect(store.receivables.get(r.id)).toMatchObject({ status: 'in_settlement', balanceMinor: 1000 });
    expect(await svc.decideSettlement({ id: 'adam', kind: 'human' }, p.settlement.id, 'approve', CID)).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('ta sama propozycja dwa razy nie tworzy dwóch ugód; raty muszą sumować się do salda', async () => {
    const { svc, store } = setup();
    const r = (await svc.addReceivable(INV))!;
    expect((await svc.proposeSettlement({ id: 'a', kind: 'agent' }, r.id, inst, CID)).ok).toBe(true);
    expect(await svc.proposeSettlement({ id: 'a', kind: 'agent' }, r.id, inst, CID)).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(store.settlements.size).toBe(1);
    const r2 = (await svc.addReceivable({ ...INV, invoiceNumber: 'FV/2026/12/003' }))!;
    expect(await svc.proposeSettlement({ id: 'a', kind: 'agent' }, r2.id, [{ dueDate: '2027-01-01', amountMinor: 1 }], CID)).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
  });
});

describe('windykacja: wire i definicje', () => {
  it('bank-exec domyślnie wyłączony', () => {
    expect(isBankExecEnabled({})).toBe(false);
    expect(isBankExecEnabled({ BANK_EXEC_ENABLED: '1' })).toBe(true);
    const { store, inbox, audit, clock } = setup();
    const w = wireCollections({ db: { query: async () => ({ rows: [] }) }, clock, env: {}, inbox, audit, store });
    expect(w.bankExec).toBeUndefined();
    expect(w.service).toBeUndefined();
    expect(isCollectionsEnabled({ COLLECTIONS_ENABLED: '1' })).toBe(true);
    const on = wireCollections({ db: { query: async () => ({ rows: [] }) }, clock, env: { COLLECTIONS_ENABLED: '1' }, inbox, audit, store });
    expect(on.service).toBeDefined();
    expect(on.bankExec).toBeUndefined();
  });

  it('proces i agenci: jeden approval, agent bez narzędzi spoza allowlisty', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/collections.yaml'), 'utf8')) as { steps: Array<{ kind: string; intent_type?: string }> };
    expect(proc.steps.filter((s) => s.kind === 'approval')).toHaveLength(1);
    expect(proc.steps.at(-1)?.intent_type).toBe(INTENT_SETTLEMENT_APPROVE);
    const allow = new Set(['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric']);
    for (const f of ['dunning-agent', 'settlement-drafter']) {
      const a = parse(readFileSync(resolve(ROOT, `agents/collections/${f}.yaml`), 'utf8')) as { max_autonomy: number; tools: string[] };
      expect(a.max_autonomy).toBe(1);
      expect(a.tools.every((t) => allow.has(t))).toBe(true);
    }
  });
});
