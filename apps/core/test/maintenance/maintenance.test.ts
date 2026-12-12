import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakeMaintenanceScheduling } from '../../src/maintenance/ports.js';
import { registerMaintenanceRoutes } from '../../src/maintenance/routes.js';
import { MaintenanceService } from '../../src/maintenance/service.js';
import { InMemoryMaintenanceStore, PgMaintenanceStore } from '../../src/maintenance/store.js';
import { MAINTENANCE_DOWNTIME_INTENT, MaintenanceError, type Actor } from '../../src/maintenance/types.js';
import { createMaintenance, isMaintenanceEnabled } from '../../src/maintenance/wire.js';

const ROOT = resolve(__dirname, '../../../..');
const BOSS: Actor = { kind: 'human', id: '22222222-2222-4222-8222-222222222222' };
const AGENT: Actor = { kind: 'agent', id: '00000000-0000-4000-8000-000000095401' };

function setup() {
  const clock = new FakeClock(new Date('2026-12-07T09:00:00Z'));
  const store = new InMemoryMaintenanceStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const scheduling = new FakeMaintenanceScheduling();
  let n = 0;
  const svc = new MaintenanceService({ clock, store, inbox, audit, scheduling, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, scheduling, svc };
}
type S = ReturnType<typeof setup>;
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof MaintenanceError ? e.code : 'OTHER';
  }
};
async function plannedOrder(s: S) {
  const { asset } = await s.svc.registerAsset(AGENT, { ref: 'LUM-PRASA-1', kind: 'machine' });
  const { order } = await s.svc.createWorkOrder(AGENT, { ref: 'ZS-1', assetId: asset.id, kind: 'corrective', priority: 'high' });
  await s.svc.planWorkOrder(AGENT, order.id, '2026-12-10');
  return order.id;
}

describe('aktywa', () => {
  it('idempotentne po ref, inne dane = CONFLICT, walidacja', async () => {
    const s = setup();
    const a = await s.svc.registerAsset(AGENT, { ref: 'LUM-PRASA-1', kind: 'machine' });
    const b = await s.svc.registerAsset(AGENT, { ref: 'LUM-PRASA-1', kind: 'machine' });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.asset.id).toBe(a.asset.id);
    expect(await code(s.svc.registerAsset(AGENT, { ref: 'LUM-PRASA-1', kind: 'vehicle' }))).toBe('CONFLICT');
    expect(await code(s.svc.registerAsset(AGENT, { ref: 'zly ref!', kind: 'machine' }))).toBe('INVALID');
    expect(await code(s.svc.registerAsset(AGENT, { ref: 'X', kind: 'rocket' as never }))).toBe('INVALID');
  });
});

describe('przeglady', () => {
  it('plan, termin zalezny od wykonania, idempotencja logu', async () => {
    const s = setup();
    const { asset } = await s.svc.registerAsset(AGENT, { ref: 'LUM-WOZEK-1', kind: 'vehicle' });
    const { plan } = await s.svc.createInspectionPlan(AGENT, { ref: 'PRZ-1', assetId: asset.id, cadenceDays: 30, firstDue: '2026-12-08' });
    expect((await s.svc.dueInspections(3)).map((p) => p.ref)).toEqual(['PRZ-1']);
    expect(await s.svc.dueInspections(0)).toEqual([]);
    const done = await s.svc.recordInspection(AGENT, plan.id, '2026-12-07');
    expect(done.lastDone).toBe('2026-12-07');
    expect(done.nextDue).toBe('2027-01-06');
    const again = await s.svc.recordInspection(AGENT, plan.id, '2026-12-07');
    expect(again.nextDue).toBe('2027-01-06');
    expect(s.audit.entries.filter((e) => e.action === 'maintenance.inspection.recorded')).toHaveLength(1);
  });
  it('walidacja: przeszlosc, przyszlosc, okno, nieznane aktywo', async () => {
    const s = setup();
    const { asset } = await s.svc.registerAsset(AGENT, { ref: 'A1', kind: 'tool' });
    expect(await code(s.svc.createInspectionPlan(AGENT, { ref: 'P1', assetId: asset.id, cadenceDays: 0, firstDue: '2026-12-08' }))).toBe('INVALID');
    expect(await code(s.svc.createInspectionPlan(AGENT, { ref: 'P1', assetId: asset.id, cadenceDays: 30, firstDue: '2026-12-01' }))).toBe('INVALID');
    expect(await code(s.svc.createInspectionPlan(AGENT, { ref: 'P1', assetId: asset.id, cadenceDays: 30, firstDue: '2026-13-45' }))).toBe('INVALID');
    expect(await code(s.svc.createInspectionPlan(AGENT, { ref: 'P1', assetId: 'nie-ma', cadenceDays: 30, firstDue: '2026-12-08' }))).toBe('NOT_FOUND');
    expect(await code(s.svc.dueInspections(9999))).toBe('INVALID');
    const { plan } = await s.svc.createInspectionPlan(AGENT, { ref: 'P2', assetId: asset.id, cadenceDays: 30, firstDue: '2026-12-08' });
    expect(await code(s.svc.recordInspection(AGENT, plan.id, '2026-12-20'))).toBe('INVALID');
  });
});

describe('zlecenia serwisowe', () => {
  it('przeplyw: zgloszone, zaplanowane, propozycja przestoju, zatwierdzenie czlowieka, zamkniecie', async () => {
    const s = setup();
    const id = await plannedOrder(s);
    const p = await s.svc.proposeDowntime(AGENT, id);
    expect(p.order.status).toBe('downtime_proposed');
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]?.type).toBe(MAINTENANCE_DOWNTIME_INTENT);
    expect(s.scheduling.scheduled.size).toBe(0);
    const ap = await s.svc.approveDowntime(BOSS, id);
    expect(ap.status).toBe('scheduled');
    expect(ap.dispatchRef).toBe('CMMS-0001');
    const done = await s.svc.completeWorkOrder(BOSS, id);
    expect(done.status).toBe('done');
  });
  it('powtorna propozycja nie dubluje inboxa', async () => {
    const s = setup();
    const id = await plannedOrder(s);
    await s.svc.proposeDowntime(AGENT, id);
    const r = await s.svc.proposeDowntime(AGENT, id);
    expect(r.intentId).toBeNull();
    expect(s.inbox.items).toHaveLength(1);
  });
  it('agent nie zatwierdzi przestoju ani nie zamknie zlecenia', async () => {
    const s = setup();
    const id = await plannedOrder(s);
    await s.svc.proposeDowntime(AGENT, id);
    expect(await code(s.svc.approveDowntime(AGENT, id))).toBe('FORBIDDEN');
    await s.svc.approveDowntime(BOSS, id);
    expect(await code(s.svc.completeWorkOrder(AGENT, id))).toBe('FORBIDDEN');
    expect(s.scheduling.scheduled.size).toBe(1);
  });
  it('porazka portu CMMS: DISPATCH_FAILED, status do ponowienia, ponowienie idempotentne', async () => {
    const s = setup();
    const id = await plannedOrder(s);
    await s.svc.proposeDowntime(AGENT, id);
    s.scheduling.failNext = true;
    expect(await code(s.svc.approveDowntime(BOSS, id))).toBe('DISPATCH_FAILED');
    expect((await s.store.getOrder(id))?.status).toBe('downtime_proposed');
    const ok = await s.svc.approveDowntime(BOSS, id);
    expect(ok.status).toBe('scheduled');
    expect(s.scheduling.scheduled.size).toBe(1);
  });
  it('kolejnosc stanow: nie zamkniesz niezatwierdzonego, nie zaplanujesz zamknietego', async () => {
    const s = setup();
    const id = await plannedOrder(s);
    expect(await code(s.svc.completeWorkOrder(BOSS, id))).toBe('CONFLICT');
    expect(await code(s.svc.approveDowntime(BOSS, id))).toBe('CONFLICT');
    await s.svc.proposeDowntime(AGENT, id);
    await s.svc.approveDowntime(BOSS, id);
    await s.svc.completeWorkOrder(BOSS, id);
    expect(await code(s.svc.planWorkOrder(AGENT, id, '2026-12-12'))).toBe('CONFLICT');
    expect(await code(s.svc.planWorkOrder(AGENT, 'nie-ma', '2026-12-12'))).toBe('NOT_FOUND');
  });
  it('idempotencja po ref i walidacja', async () => {
    const s = setup();
    const { asset } = await s.svc.registerAsset(AGENT, { ref: 'A1', kind: 'building' });
    const a = await s.svc.createWorkOrder(AGENT, { ref: 'ZS-9', assetId: asset.id, kind: 'preventive', priority: 'low' });
    const b = await s.svc.createWorkOrder(AGENT, { ref: 'ZS-9', assetId: asset.id, kind: 'preventive', priority: 'low' });
    expect(b.created).toBe(false);
    expect(b.order.id).toBe(a.order.id);
    expect(await code(s.svc.createWorkOrder(AGENT, { ref: 'ZS-9', assetId: asset.id, kind: 'preventive', priority: 'high' }))).toBe('CONFLICT');
    expect(await code(s.svc.createWorkOrder(AGENT, { ref: 'ZS-8', assetId: asset.id, kind: 'x' as never, priority: 'low' }))).toBe('INVALID');
    expect(await code(s.svc.createWorkOrder(AGENT, { ref: 'ZS-8', assetId: 'nie-ma', kind: 'preventive', priority: 'low' }))).toBe('NOT_FOUND');
  });
});

describe('trasy, wire, magazyn, procesy', () => {
  it('trasy: 401, 403, 409 gdy wylaczony, 200, 400', async () => {
    const s = setup();
    const mk = async (service: MaintenanceService | undefined, role: 'admin' | 'viewer' | null) => {
      const app = Fastify();
      registerMaintenanceRoutes(app, { service, authenticate: async () => (role ? { id: BOSS.id, role } : undefined) });
      await app.ready();
      return app;
    };
    const url = '/api/v1/maintenance/assets';
    const body = { ref: 'LUM-1', kind: 'machine' };
    expect((await (await mk(s.svc, null)).inject({ method: 'POST', url, payload: body })).statusCode).toBe(401);
    expect((await (await mk(s.svc, 'viewer')).inject({ method: 'POST', url, payload: body })).statusCode).toBe(403);
    expect((await (await mk(undefined, 'admin')).inject({ method: 'POST', url, payload: body })).statusCode).toBe(409);
    expect((await (await mk(s.svc, 'admin')).inject({ method: 'POST', url, payload: body })).statusCode).toBe(200);
    expect((await (await mk(s.svc, 'admin')).inject({ method: 'POST', url, payload: { ref: '!', kind: 'machine' } })).statusCode).toBe(400);
  });
  it('wire: domyslnie wylaczony', () => {
    const s = setup();
    const base = { db: { query: async () => ({ rows: [] }) }, clock: s.clock, inbox: s.inbox, audit: s.audit, scheduling: s.scheduling };
    expect(isMaintenanceEnabled({})).toBe(false);
    expect(createMaintenance({ ...base, env: {} })).toBeUndefined();
    expect(createMaintenance({ ...base, env: { MAINTENANCE_ENABLED: '1' } })?.service).toBeInstanceOf(MaintenanceService);
  });
  it('PgMaintenanceStore: idempotentny insert zwraca istniejacy wiersz (atrapa Queryable)', async () => {
    const row = { id: 'x', ref: 'A1', kind: 'machine', created_at: new Date('2026-12-07T09:00:00Z') };
    const calls: string[] = [];
    const db = {
      query: async (sql: string) => {
        calls.push(sql);
        return { rows: sql.startsWith('INSERT') ? [] : [row] };
      },
    };
    const r = await new PgMaintenanceStore(db as never).insertAsset({ id: 'n', ref: 'A1', kind: 'machine', createdAt: '2026-12-07T09:00:00.000Z' });
    expect(r.created).toBe(false);
    expect(r.asset.id).toBe('x');
    expect(calls[0]).toMatch(/ON CONFLICT/);
  });
  it('proces i agent: jeden krok approval, narzedzia z allowlisty', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/maintenance-breakdown.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval').map((x) => x.intent_type)).toEqual([MAINTENANCE_DOWNTIME_INTENT]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric'];
    const a = parse(readFileSync(resolve(ROOT, 'agents/maintenance/maintenance-planner.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
    for (const t of a.tools) expect(allow).toContain(t);
  });
});
