import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakeSupplierDispatch, FakeSupplierVerification } from '../../src/procurement/ports.js';
import { registerProcurementRoutes } from '../../src/procurement/routes.js';
import { ProcurementService } from '../../src/procurement/service.js';
import { InMemoryProcurementStore, PgProcurementStore } from '../../src/procurement/store.js';
import { PROCUREMENT_CONTRACT_INTENT, PROCUREMENT_ORDER_INTENT, ProcurementError, type Actor } from '../../src/procurement/types.js';
import { createProcurement, isProcurementEnabled } from '../../src/procurement/wire.js';

const ROOT = resolve(__dirname, '../../../..');
const REQUESTER = '11111111-1111-4111-8111-111111111111';
const BOSS: Actor = { kind: 'human', id: '22222222-2222-4222-8222-222222222222' };
const AGENT: Actor = { kind: 'agent', id: '00000000-0000-4000-8000-000000095201' };

function setup() {
  const clock = new FakeClock(new Date('2026-12-07T09:00:00Z'));
  const store = new InMemoryProcurementStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const verification = new FakeSupplierVerification();
  verification.allow('SUP-A', 'SUP-B');
  const dispatch = new FakeSupplierDispatch();
  let n = 0;
  const svc = new ProcurementService({ clock, store, inbox, audit, verification, dispatch, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, verification, dispatch, svc };
}
type S = ReturnType<typeof setup>;

async function approvedReq(s: S, ref = 'ZAP-1') {
  const { requisition } = await s.svc.createRequisition(AGENT, { ref, itemRef: 'MAT-100', qty: 10, requestedBy: REQUESTER });
  await s.svc.submitRequisition(AGENT, requisition.id);
  return s.svc.decideRequisition(BOSS, requisition.id, true);
}
async function sentRfq(s: S) {
  const req = await approvedReq(s);
  const { rfq } = await s.svc.createRfq(AGENT, req.id, ['SUP-A', 'SUP-B']);
  await s.svc.sendRfq(BOSS, rfq.id);
  return { req, rfqId: rfq.id };
}
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof ProcurementError ? e.code : 'OTHER';
  }
};

describe('zapotrzebowanie', () => {
  it('idempotentne po ref, inne dane = CONFLICT, walidacja', async () => {
    const s = setup();
    const a = await s.svc.createRequisition(AGENT, { ref: 'ZAP-1', itemRef: 'MAT-1', qty: 5, requestedBy: REQUESTER });
    const b = await s.svc.createRequisition(AGENT, { ref: 'ZAP-1', itemRef: 'MAT-1', qty: 5, requestedBy: REQUESTER });
    expect(b.created).toBe(false);
    expect(b.requisition.id).toBe(a.requisition.id);
    expect(s.store.requisitions.size).toBe(1);
    expect(await code(s.svc.createRequisition(AGENT, { ref: 'ZAP-1', itemRef: 'MAT-1', qty: 6, requestedBy: REQUESTER }))).toBe('CONFLICT');
    for (const qty of [0, -1, 1.5, 1_000_001, Number.NaN]) expect(await code(s.svc.createRequisition(AGENT, { ref: 'Z', itemRef: 'M', qty, requestedBy: REQUESTER }))).toBe('INVALID');
    expect(await code(s.svc.createRequisition(AGENT, { ref: '', itemRef: 'M', qty: 1, requestedBy: REQUESTER }))).toBe('INVALID');
  });

  it('decyzja tylko czlowiek, nie wnioskodawca, tylko po zlozeniu', async () => {
    const s = setup();
    const { requisition } = await s.svc.createRequisition(AGENT, { ref: 'ZAP-2', itemRef: 'M', qty: 1, requestedBy: REQUESTER });
    expect(await code(s.svc.decideRequisition(BOSS, requisition.id, true))).toBe('CONFLICT');
    await s.svc.submitRequisition(AGENT, requisition.id);
    expect(await code(s.svc.decideRequisition(AGENT, requisition.id, true))).toBe('FORBIDDEN');
    expect(await code(s.svc.decideRequisition({ kind: 'human', id: REQUESTER }, requisition.id, true))).toBe('FORBIDDEN');
    expect((await s.svc.decideRequisition(BOSS, requisition.id, false)).status).toBe('rejected');
    expect(await code(s.svc.decideRequisition(BOSS, requisition.id, true))).toBe('CONFLICT');
    expect(await code(s.svc.submitRequisition(AGENT, 'brak'))).toBe('NOT_FOUND');
  });
});

describe('RFQ', () => {
  it('wymaga zatwierdzonego zapotrzebowania, dedupuje dostawcow, jeden RFQ na zapotrzebowanie', async () => {
    const s = setup();
    const { requisition } = await s.svc.createRequisition(AGENT, { ref: 'ZAP-3', itemRef: 'M', qty: 1, requestedBy: REQUESTER });
    expect(await code(s.svc.createRfq(AGENT, requisition.id, ['SUP-A']))).toBe('CONFLICT');
    const req = await approvedReq(s);
    expect(await code(s.svc.createRfq(AGENT, req.id, []))).toBe('INVALID');
    expect(await code(s.svc.createRfq(AGENT, req.id, Array.from({ length: 11 }, (_, i) => `S${i}`)))).toBe('INVALID');
    expect(await code(s.svc.createRfq(AGENT, req.id, ['SUP-X']))).toBe('SUPPLIER_NOT_VERIFIED');
    const a = await s.svc.createRfq(AGENT, req.id, ['SUP-A', 'SUP-A', 'SUP-B']);
    expect(a.rfq.supplierRefs).toEqual(['SUP-A', 'SUP-B']);
    const b = await s.svc.createRfq(AGENT, req.id, ['SUP-A']);
    expect(b.created).toBe(false);
    expect(b.rfq.id).toBe(a.rfq.id);
  });

  it('wyslanie tylko czlowiek; agent FORBIDDEN i dostawca nic nie dostaje; powtorka idempotentna', async () => {
    const s = setup();
    const req = await approvedReq(s);
    const { rfq } = await s.svc.createRfq(AGENT, req.id, ['SUP-A', 'SUP-B']);
    expect(await code(s.svc.sendRfq(AGENT, rfq.id))).toBe('FORBIDDEN');
    expect(s.dispatch.rfqs.size).toBe(0);
    s.dispatch.failNext = true;
    expect(await code(s.svc.sendRfq(BOSS, rfq.id))).toBe('DISPATCH_FAILED');
    expect((await s.store.getRfq(rfq.id))?.status).toBe('draft');
    await s.svc.sendRfq(BOSS, rfq.id);
    await s.svc.sendRfq(BOSS, rfq.id);
    expect(s.dispatch.rfqs.size).toBe(2);
  });

  it('oferty: tylko po wyslaniu, tylko od adresatow, idempotentne', async () => {
    const s = setup();
    const req = await approvedReq(s);
    const { rfq } = await s.svc.createRfq(AGENT, req.id, ['SUP-A']);
    expect(await code(s.svc.recordQuote(AGENT, rfq.id, 'SUP-A', 5))).toBe('CONFLICT');
    await s.svc.sendRfq(BOSS, rfq.id);
    expect(await code(s.svc.recordQuote(AGENT, rfq.id, 'SUP-B', 5))).toBe('INVALID');
    expect(await code(s.svc.recordQuote(AGENT, rfq.id, 'SUP-A', 0))).toBe('INVALID');
    expect((await s.svc.recordQuote(AGENT, rfq.id, 'SUP-A', 5)).created).toBe(true);
    expect((await s.svc.recordQuote(AGENT, rfq.id, 'SUP-A', 5)).created).toBe(false);
    expect(await code(s.svc.recordQuote(AGENT, rfq.id, 'SUP-A', 9))).toBe('CONFLICT');
  });
});

describe('zamowienie', () => {
  it('agent tylko proponuje (inbox), dostawca dostaje zamowienie po decyzji czlowieka, raz', async () => {
    const s = setup();
    const { req, rfqId } = await sentRfq(s);
    await s.svc.recordQuote(AGENT, rfqId, 'SUP-A', 7);
    const p = await s.svc.proposeOrder(AGENT, rfqId, 'SUP-A', 'PO-2026-001');
    expect(p.order.status).toBe('draft');
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]?.type).toBe(PROCUREMENT_ORDER_INTENT);
    expect(s.dispatch.orders.size).toBe(0);
    const again = await s.svc.proposeOrder(AGENT, rfqId, 'SUP-A', 'PO-2026-001');
    expect(again.created).toBe(false);
    expect(s.inbox.items).toHaveLength(1);
    expect(await code(s.svc.decideOrder(AGENT, p.order.id, true))).toBe('FORBIDDEN');
    expect(s.dispatch.orders.size).toBe(0);
    const done = await s.svc.decideOrder(BOSS, p.order.id, true);
    expect(done.status).toBe('sent');
    expect(done.dispatchRef).toMatch(/^DSP-/);
    expect(s.dispatch.orders.size).toBe(1);
    expect((await s.store.getRequisition(req.id))?.status).toBe('ordered');
    expect(await code(s.svc.decideOrder(BOSS, p.order.id, true))).toBe('CONFLICT');
  });

  it('brak oferty, inny dostawca dla tego samego zapotrzebowania, niezweryfikowany dostawca', async () => {
    const s = setup();
    const { rfqId } = await sentRfq(s);
    expect(await code(s.svc.proposeOrder(AGENT, rfqId, 'SUP-A', 'PO-1'))).toBe('INVALID');
    await s.svc.recordQuote(AGENT, rfqId, 'SUP-A', 3);
    await s.svc.recordQuote(AGENT, rfqId, 'SUP-B', 3);
    expect(await code(s.svc.proposeOrder(AGENT, rfqId, 'SUP-A', 'bad ref!'))).toBe('INVALID');
    await s.svc.proposeOrder(AGENT, rfqId, 'SUP-A', 'PO-1');
    expect(await code(s.svc.proposeOrder(AGENT, rfqId, 'SUP-B', 'PO-2'))).toBe('CONFLICT');
  });

  it('odrzucenie nie wysyla; porazka portu zostawia approved i ponowienie nie dubluje', async () => {
    const s = setup();
    const { rfqId } = await sentRfq(s);
    await s.svc.recordQuote(AGENT, rfqId, 'SUP-A', 3);
    const p = await s.svc.proposeOrder(AGENT, rfqId, 'SUP-A', 'PO-9');
    s.dispatch.failNext = true;
    expect(await code(s.svc.decideOrder(BOSS, p.order.id, true))).toBe('DISPATCH_FAILED');
    expect((await s.store.getOrder(p.order.id))?.status).toBe('approved');
    expect((await s.svc.decideOrder(BOSS, p.order.id, true)).status).toBe('sent');
    expect(s.dispatch.orders.size).toBe(1);
    const s2 = setup();
    const r2 = await sentRfq(s2);
    await s2.svc.recordQuote(AGENT, r2.rfqId, 'SUP-A', 3);
    const p2 = await s2.svc.proposeOrder(AGENT, r2.rfqId, 'SUP-A', 'PO-10');
    expect((await s2.svc.decideOrder(BOSS, p2.order.id, false)).status).toBe('rejected');
    expect(s2.dispatch.orders.size).toBe(0);
  });

  it('niska ocena dostawcy oznacza low_score w intencji', async () => {
    const s = setup();
    await s.svc.recordScore(AGENT, { supplierRef: 'SUP-A', period: '2026-11', onTimePct: 20, qualityPct: 30 });
    const { rfqId } = await sentRfq(s);
    await s.svc.recordQuote(AGENT, rfqId, 'SUP-A', 3);
    await s.svc.proposeOrder(AGENT, rfqId, 'SUP-A', 'PO-L');
    expect((s.inbox.items[0]?.payload as { low_score: boolean }).low_score).toBe(true);
  });
});

describe('ocena dostawcow', () => {
  it('score 60/40, idempotencja, granice, ranking z najnowszych okresow', async () => {
    const s = setup();
    const a = await s.svc.recordScore(AGENT, { supplierRef: 'SUP-A', period: '2026-10', onTimePct: 100, qualityPct: 50 });
    expect(a.score.score).toBe(80);
    expect((await s.svc.recordScore(AGENT, { supplierRef: 'SUP-A', period: '2026-10', onTimePct: 100, qualityPct: 50 })).created).toBe(false);
    expect(await code(s.svc.recordScore(AGENT, { supplierRef: 'SUP-A', period: '2026-10', onTimePct: 90, qualityPct: 50 }))).toBe('CONFLICT');
    for (const bad of [{ onTimePct: 101, qualityPct: 0 }, { onTimePct: -1, qualityPct: 0 }, { onTimePct: 1.5, qualityPct: 0 }]) expect(await code(s.svc.recordScore(AGENT, { supplierRef: 'S', period: '2026-10', ...bad }))).toBe('INVALID');
    expect(await code(s.svc.recordScore(AGENT, { supplierRef: 'S', period: '2026-13', onTimePct: 1, qualityPct: 1 }))).toBe('INVALID');
    await s.svc.recordScore(AGENT, { supplierRef: 'SUP-A', period: '2026-11', onTimePct: 0, qualityPct: 0 });
    await s.svc.recordScore(AGENT, { supplierRef: 'SUP-B', period: '2026-09', onTimePct: 50, qualityPct: 50 });
    expect((await s.svc.ranking()).map((r) => [r.supplierRef, r.score])).toEqual([['SUP-B', 50], ['SUP-A', 0]]);
  });
});

describe('umowy zakupowe', () => {
  const input = { ref: 'UM-1', supplierRef: 'SUP-A', validFrom: '2026-12-01', validTo: '2027-01-15' };
  it('podpis tylko czlowiek po propozycji; agent FORBIDDEN; idempotentny szkic', async () => {
    const s = setup();
    const { contract } = await s.svc.draftContract(AGENT, input);
    expect((await s.svc.draftContract(AGENT, input)).created).toBe(false);
    expect(await code(s.svc.draftContract(AGENT, { ...input, validTo: '2027-02-01' }))).toBe('CONFLICT');
    expect(await code(s.svc.draftContract(AGENT, { ...input, ref: 'UM-2', validTo: '2026-11-30' }))).toBe('INVALID');
    expect(await code(s.svc.signContract(BOSS, contract.id))).toBe('CONFLICT');
    await s.svc.proposeContractSignature(AGENT, contract.id);
    expect(s.inbox.items[0]?.type).toBe(PROCUREMENT_CONTRACT_INTENT);
    expect(await code(s.svc.proposeContractSignature(AGENT, contract.id))).toBe('CONFLICT');
    expect(await code(s.svc.signContract(AGENT, contract.id))).toBe('FORBIDDEN');
    expect((await s.svc.signContract(BOSS, contract.id)).status).toBe('signed');
    expect(await code(s.svc.signContract(BOSS, contract.id))).toBe('CONFLICT');
    expect(await code(s.svc.terminateContract(AGENT, contract.id))).toBe('FORBIDDEN');
  });

  it('wygasajace umowy: tylko podpisane, w horyzoncie, niewygasle', async () => {
    const s = setup();
    for (const [ref, to] of [['U-A', '2026-12-20'], ['U-B', '2027-06-01'], ['U-C', '2026-12-01'], ['U-D', '2026-12-07']] as const) {
      const { contract } = await s.svc.draftContract(AGENT, { ref, supplierRef: 'SUP-A', validFrom: '2026-01-01', validTo: to });
      await s.svc.proposeContractSignature(AGENT, contract.id);
      await s.svc.signContract(BOSS, contract.id);
    }
    await s.svc.draftContract(AGENT, { ref: 'U-E', supplierRef: 'SUP-A', validFrom: '2026-01-01', validTo: '2026-12-10' });
    expect((await s.svc.expiringContracts(30)).map((c) => c.ref)).toEqual(['U-D', 'U-A']);
    expect(await code(s.svc.expiringContracts(-1))).toBe('INVALID');
  });

  it('niezweryfikowany dostawca blokuje propozycje podpisu', async () => {
    const s = setup();
    const { contract } = await s.svc.draftContract(AGENT, { ...input, supplierRef: 'SUP-X' });
    expect(await code(s.svc.proposeContractSignature(AGENT, contract.id))).toBe('SUPPLIER_NOT_VERIFIED');
  });
});

describe('trasy, wire, PgStore, definicje', () => {
  it('trasy: 401, 403 dla viewer, 409 gdy wylaczony, 403 przy agencie nie dotyczy (zawsze czlowiek)', async () => {
    const s = setup();
    const mk = async (service: ProcurementService | undefined, role: 'admin' | 'viewer' | null) => {
      const app = Fastify();
      registerProcurementRoutes(app, { service, authenticate: async () => (role ? { id: BOSS.id, role } : undefined) });
      return app;
    };
    const body = { ref: 'ZAP-R', itemRef: 'M', qty: 1 };
    expect((await (await mk(s.svc, null)).inject({ method: 'POST', url: '/api/v1/procurement/requisitions', payload: body })).statusCode).toBe(401);
    expect((await (await mk(s.svc, 'viewer')).inject({ method: 'POST', url: '/api/v1/procurement/requisitions', payload: body })).statusCode).toBe(403);
    expect((await (await mk(undefined, 'admin')).inject({ method: 'POST', url: '/api/v1/procurement/requisitions', payload: body })).statusCode).toBe(409);
    const ok = await (await mk(s.svc, 'admin')).inject({ method: 'POST', url: '/api/v1/procurement/requisitions', payload: body });
    expect(ok.statusCode).toBe(200);
    const bad = await (await mk(s.svc, 'admin')).inject({ method: 'POST', url: '/api/v1/procurement/requisitions', payload: { ref: 'X', itemRef: 'M', qty: 'a' } });
    expect(bad.statusCode).toBe(400);
  });

  it('wire: domyslnie wylaczony', () => {
    const s = setup();
    const base = { db: { query: async () => ({ rows: [] }) }, clock: s.clock, inbox: s.inbox, audit: s.audit, verification: s.verification, dispatch: s.dispatch };
    expect(isProcurementEnabled({})).toBe(false);
    expect(createProcurement({ ...base, env: {} })).toBeUndefined();
    expect(createProcurement({ ...base, env: { PROCUREMENT_ENABLED: '1' } })?.service).toBeInstanceOf(ProcurementService);
  });

  it('PgProcurementStore: idempotentny insert zwraca istniejacy wiersz (atrapa Queryable)', async () => {
    const row = { id: 'x', ref: 'ZAP-1', item_ref: 'M', qty: 1, requested_by: 'u', status: 'draft', decided_by: null, created_at: new Date('2026-12-07T09:00:00Z') };
    const calls: string[] = [];
    const db = {
      query: async (sql: string) => {
        calls.push(sql);
        return { rows: sql.startsWith('INSERT') ? [] : [row] };
      },
    };
    const r = await new PgProcurementStore(db as never).insertRequisition({ id: 'n', ref: 'ZAP-1', itemRef: 'M', qty: 1, requestedBy: 'u', status: 'draft', decidedBy: null, createdAt: '2026-12-07T09:00:00.000Z' });
    expect(r.created).toBe(false);
    expect(r.requisition.id).toBe('x');
    expect(calls[0]).toMatch(/ON CONFLICT \(ref\) DO NOTHING/);
  });

  it('proces ma jeden krok approval na intent.procurement.order; agenci z allowlisty', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/purchase-to-order.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval').map((x) => x.intent_type)).toEqual([PROCUREMENT_ORDER_INTENT]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric'];
    for (const f of ['rfq-agent', 'supplier-scorer']) {
      const a = parse(readFileSync(resolve(ROOT, `agents/procurement/${f}.yaml`), 'utf8')) as { max_autonomy: number; tools: string[] };
      expect(a.max_autonomy).toBe(1);
      for (const t of a.tools) expect(allow).toContain(t);
    }
  });
});
