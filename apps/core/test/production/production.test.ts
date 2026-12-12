import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakeProductionExecution } from '../../src/production/ports.js';
import { registerProductionRoutes } from '../../src/production/routes.js';
import { ProductionService } from '../../src/production/service.js';
import { InMemoryProductionStore } from '../../src/production/store.js';
import { PRODUCTION_CLOSE_INTENT, PRODUCTION_RELEASE_INTENT, ProductionError, type Actor } from '../../src/production/types.js';
import { createProduction, isProductionEnabled } from '../../src/production/wire.js';

const ROOT = resolve(__dirname, '../../../..');
const BOSS: Actor = { kind: 'human', id: '22222222-2222-4222-8222-222222222222' };
const AGENT: Actor = { kind: 'agent', id: '00000000-0000-4000-8000-000000095301' };

function setup() {
  const clock = new FakeClock(new Date('2026-12-07T09:00:00Z'));
  const store = new InMemoryProductionStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const execution = new FakeProductionExecution();
  let n = 0;
  const svc = new ProductionService({ clock, store, inbox, audit, execution, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, execution, svc };
}
type S = ReturnType<typeof setup>;
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof ProductionError ? e.code : 'OTHER';
  }
};
const LINES = [
  { componentRef: 'LUM-SZKLO-1', qty: 2 },
  { componentRef: 'LUM-RAMA-1', qty: 1 },
];
async function plannedOrder(s: S, qty = 10) {
  const { bom } = await s.svc.createBom(AGENT, { ref: 'BOM-1', productRef: 'LUM-LAMPA-1', lines: LINES });
  const { order } = await s.svc.createOrder(AGENT, { ref: 'ZP-1', bomId: bom.id, qty });
  await s.svc.planOrder(AGENT, order.id, '2026-12-08', '2026-12-12');
  return order.id;
}
async function releasedOrder(s: S) {
  const id = await plannedOrder(s);
  await s.svc.proposeRelease(AGENT, id);
  await s.svc.releaseOrder(BOSS, id);
  return id;
}

describe('BOM', () => {
  it('idempotentny po ref, inne dane = CONFLICT, walidacja', async () => {
    const s = setup();
    const a = await s.svc.createBom(AGENT, { ref: 'BOM-1', productRef: 'P1', lines: LINES });
    const b = await s.svc.createBom(AGENT, { ref: 'BOM-1', productRef: 'P1', lines: LINES });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(await code(s.svc.createBom(AGENT, { ref: 'BOM-1', productRef: 'P1', lines: [{ componentRef: 'X', qty: 1 }] }))).toBe('CONFLICT');
    expect(await code(s.svc.createBom(AGENT, { ref: 'BOM-2', productRef: 'P1', lines: [] }))).toBe('INVALID');
    expect(await code(s.svc.createBom(AGENT, { ref: 'BOM-2', productRef: 'P1', lines: [{ componentRef: 'X', qty: 0 }] }))).toBe('INVALID');
    expect(await code(s.svc.createBom(AGENT, { ref: 'BOM-2', productRef: 'P1', lines: [{ componentRef: 'X', qty: 1 }, { componentRef: 'X', qty: 2 }] }))).toBe('INVALID');
    expect(await code(s.svc.createBom(AGENT, { ref: 'zly ref', productRef: 'P1', lines: LINES }))).toBe('INVALID');
  });
});

describe('zlecenia i plan', () => {
  it('idempotencja, walidacja ilosci i BOM', async () => {
    const s = setup();
    const { bom } = await s.svc.createBom(AGENT, { ref: 'BOM-1', productRef: 'P1', lines: LINES });
    const a = await s.svc.createOrder(AGENT, { ref: 'ZP-1', bomId: bom.id, qty: 5 });
    const b = await s.svc.createOrder(AGENT, { ref: 'ZP-1', bomId: bom.id, qty: 5 });
    expect(b.created).toBe(false);
    expect(b.order.id).toBe(a.order.id);
    expect(await code(s.svc.createOrder(AGENT, { ref: 'ZP-1', bomId: bom.id, qty: 6 }))).toBe('CONFLICT');
    expect(await code(s.svc.createOrder(AGENT, { ref: 'ZP-2', bomId: bom.id, qty: 0 }))).toBe('INVALID');
    expect(await code(s.svc.createOrder(AGENT, { ref: 'ZP-2', bomId: bom.id, qty: 1.5 }))).toBe('INVALID');
    expect(await code(s.svc.createOrder(AGENT, { ref: 'ZP-2', bomId: 'nie-ma', qty: 1 }))).toBe('NOT_FOUND');
  });
  it('plan: walidacja dat, harmonogram w oknie', async () => {
    const s = setup();
    const id = await plannedOrder(s);
    expect(await code(s.svc.planOrder(AGENT, id, '2026-12-01', '2026-12-05'))).toBe('INVALID');
    expect(await code(s.svc.planOrder(AGENT, id, '2026-12-12', '2026-12-08'))).toBe('INVALID');
    expect(await code(s.svc.planOrder(AGENT, id, '2026-02-31', '2026-03-01'))).toBe('INVALID');
    expect((await s.svc.schedule('2026-12-08', '2026-12-31')).map((o) => o.ref)).toEqual(['ZP-1']);
    expect(await s.svc.schedule('2027-02-01', '2027-02-28')).toEqual([]);
    expect(await code(s.svc.schedule('2026-12-31', '2026-12-01'))).toBe('INVALID');
  });
});

describe('uruchomienie', () => {
  it('propozycja do inboxa, uruchomienie tylko przez czlowieka, port idempotentny', async () => {
    const s = setup();
    const id = await plannedOrder(s);
    const p = await s.svc.proposeRelease(AGENT, id);
    expect(p.order.status).toBe('release_proposed');
    expect(s.inbox.items[0]?.type).toBe(PRODUCTION_RELEASE_INTENT);
    expect((await s.svc.proposeRelease(AGENT, id)).intentId).toBeNull();
    expect(s.inbox.items).toHaveLength(1);
    expect(await code(s.svc.releaseOrder(AGENT, id))).toBe('FORBIDDEN');
    expect(s.execution.started.size).toBe(0);
    const r = await s.svc.releaseOrder(BOSS, id);
    expect(r.status).toBe('released');
    expect(r.dispatchRef).toBe('MES-0001');
  });
  it('porazka portu MES: DISPATCH_FAILED i ponowienie bez dubla', async () => {
    const s = setup();
    const id = await plannedOrder(s);
    await s.svc.proposeRelease(AGENT, id);
    s.execution.failNext = true;
    expect(await code(s.svc.releaseOrder(BOSS, id))).toBe('DISPATCH_FAILED');
    expect((await s.store.getOrder(id))?.status).toBe('release_proposed');
    expect((await s.svc.releaseOrder(BOSS, id)).status).toBe('released');
    expect(s.execution.started.size).toBe(1);
  });
  it('kolejnosc stanow', async () => {
    const s = setup();
    const { bom } = await s.svc.createBom(AGENT, { ref: 'BOM-1', productRef: 'P1', lines: LINES });
    const { order } = await s.svc.createOrder(AGENT, { ref: 'ZP-1', bomId: bom.id, qty: 3 });
    expect(await code(s.svc.proposeRelease(AGENT, order.id))).toBe('CONFLICT');
    expect(await code(s.svc.releaseOrder(BOSS, order.id))).toBe('CONFLICT');
    expect(await code(s.svc.reportOutput(AGENT, order.id, 1, 0))).toBe('CONFLICT');
    expect(await code(s.svc.proposeRelease(AGENT, 'nie-ma'))).toBe('NOT_FOUND');
  });
});

describe('wykonanie i zamkniecie', () => {
  it('rozliczenie: zuzycie = BOM x (dobre + braki), odchylenie wzgledem planu', async () => {
    const s = setup();
    const id = await releasedOrder(s);
    await s.svc.reportOutput(AGENT, id, 9, 2);
    const prev = await s.svc.settlementPreview(id);
    expect(prev.varianceQty).toBe(1);
    expect(prev.lines.map((l) => [l.componentRef, l.consumedQty])).toEqual([['LUM-RAMA-1', 11], ['LUM-SZKLO-1', 22]]);
  });
  it('zamkniecie tylko przez czlowieka, po meldunku; powtorka nie dubluje rozliczenia', async () => {
    const s = setup();
    const id = await releasedOrder(s);
    expect(await code(s.svc.proposeClose(AGENT, id))).toBe('CONFLICT');
    expect(await code(s.svc.closeOrder(BOSS, id))).toBe('CONFLICT');
    expect(await code(s.svc.reportOutput(AGENT, id, 0, 0))).toBe('INVALID');
    await s.svc.reportOutput(AGENT, id, 10, 0);
    await s.svc.proposeClose(AGENT, id);
    expect(s.inbox.items.at(-1)?.type).toBe(PRODUCTION_CLOSE_INTENT);
    expect(await code(s.svc.closeOrder(AGENT, id))).toBe('FORBIDDEN');
    const c = await s.svc.closeOrder(BOSS, id);
    expect(c.order.status).toBe('closed');
    expect(c.varianceQty).toBe(0);
    const again = await s.svc.closeOrder(BOSS, id);
    expect(again.settlement).toHaveLength(2);
    expect((await s.store.listSettlements(id)).length).toBe(2);
  });
});

describe('trasy, wire, procesy', () => {
  it('trasy: 401, 403, 409 gdy wylaczony, 200, 400', async () => {
    const s = setup();
    const mk = async (service: ProductionService | undefined, role: 'admin' | 'viewer' | null) => {
      const app = Fastify();
      registerProductionRoutes(app, { service, authenticate: async () => (role ? { id: BOSS.id, role } : undefined) });
      await app.ready();
      return app;
    };
    const url = '/api/v1/production/boms';
    const body = { ref: 'BOM-1', productRef: 'P1', lines: LINES };
    expect((await (await mk(s.svc, null)).inject({ method: 'POST', url, payload: body })).statusCode).toBe(401);
    expect((await (await mk(s.svc, 'viewer')).inject({ method: 'POST', url, payload: body })).statusCode).toBe(403);
    expect((await (await mk(undefined, 'admin')).inject({ method: 'POST', url, payload: body })).statusCode).toBe(409);
    expect((await (await mk(s.svc, 'admin')).inject({ method: 'POST', url, payload: body })).statusCode).toBe(200);
    expect((await (await mk(s.svc, 'admin')).inject({ method: 'POST', url, payload: { ref: '!', productRef: 'P1', lines: LINES } })).statusCode).toBe(400);
  });
  it('wire: domyslnie wylaczony', () => {
    const s = setup();
    const base = { db: { query: async () => ({ rows: [] }) }, clock: s.clock, inbox: s.inbox, audit: s.audit, execution: s.execution };
    expect(isProductionEnabled({})).toBe(false);
    expect(createProduction({ ...base, env: {} })).toBeUndefined();
    expect(createProduction({ ...base, env: { PRODUCTION_ENABLED: '1' } })?.service).toBeInstanceOf(ProductionService);
  });
  it('proces: dwa kroki approval (uruchomienie, zamkniecie); agent z allowlisty', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/production-order.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval').map((x) => x.intent_type)).toEqual([PRODUCTION_RELEASE_INTENT, PRODUCTION_CLOSE_INTENT]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric'];
    const a = parse(readFileSync(resolve(ROOT, 'agents/production/production-planner.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
    for (const t of a.tools) expect(allow).toContain(t);
  });
});
