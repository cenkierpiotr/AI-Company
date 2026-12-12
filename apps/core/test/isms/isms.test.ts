import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { MgmtError, PgRepo, type MgmtActor } from '../../src/mgmt-kit/index.js';
import { IsmsService } from '../../src/isms/service.js';
import { InMemoryIsmsStore } from '../../src/isms/store.js';
import { registerIsmsRoutes } from '../../src/isms/routes.js';
import { isIsmsEnabled, wireIsms } from '../../src/isms/wire.js';
import { ISMS_SOA_INTENT } from '../../src/isms/types.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN: MgmtActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: MgmtActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000510001' };
const OWNER = '11111111-1111-4111-8111-111111111111';

function setup() {
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const store = new InMemoryIsmsStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  let n = 0;
  const svc = new IsmsService({ clock, store, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, svc };
}
const asset = { kind: 'application', title: 'CRM Lumera', ownerRef: OWNER, classification: 'confidential' };

describe('ISMS: aktywa', () => {
  it('rejestr jest idempotentny po (rodzaj, nazwa) i waliduje wejscie', async () => {
    const s = setup();
    const a = await s.svc.registerAsset(asset, AGENT);
    const b = await s.svc.registerAsset(asset, AGENT);
    expect(b.created).toBe(false);
    expect(b.asset.id).toBe(a.asset.id);
    expect(s.store.assets.rows.size).toBe(1);
    await expect(s.svc.registerAsset({ ...asset, title: '   ' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.registerAsset({ ...asset, kind: 'bogus' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.registerAsset({ ...asset, ownerRef: 'jan' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.registerAsset({ ...asset, title: 'x'.repeat(201) }, AGENT)).rejects.toBeInstanceOf(MgmtError);
  });

  it('agent moze podniesc klasyfikacje, obnizyc tylko czlowiek', async () => {
    const s = setup();
    const { asset: a } = await s.svc.registerAsset(asset, AGENT);
    expect((await s.svc.classifyAsset(a.id, 'restricted', AGENT)).classification).toBe('restricted');
    await expect(s.svc.classifyAsset(a.id, 'internal', AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.classifyAsset(a.id, 'internal', HUMAN)).classification).toBe('internal');
  });

  it('wycofanie: tylko czlowiek, raz, i nie gdy aktywny plan sie odwoluje', async () => {
    const s = setup();
    const { asset: a } = await s.svc.registerAsset(asset, HUMAN);
    const { plan } = await s.svc.registerPlan({ kind: 'dr', title: 'DR CRM', assetId: a.id, rtoClass: 'tier1', ownerRef: OWNER }, HUMAN);
    await expect(s.svc.retireAsset(a.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.retireAsset(a.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.store.plans.update(plan.id, { status: 'retired' });
    const r = await s.svc.retireAsset(a.id, HUMAN);
    expect(r).toMatchObject({ status: 'retired', retiredBy: HUMAN.id });
    await expect(s.svc.retireAsset(a.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.classifyAsset(a.id, 'public', HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.retireAsset('00000000-0000-4000-8000-00000000ffff', HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('ISMS: deklaracja stosowania (SoA)', () => {
  const impl = (declarationId: string, controlRef = 'A.5.1') => ({ declarationId, controlRef, applicable: true, implementation: 'implemented' });

  it('agent przygotowuje i proponuje, akceptuje tylko czlowiek (intent.isms.soa_accept)', async () => {
    const s = setup();
    const { declaration } = await s.svc.createDeclaration(AGENT);
    expect(declaration.version).toBe(1);
    await expect(s.svc.proposeAcceptance(declaration.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.upsertEntry(impl(declaration.id), AGENT);
    const { intentId } = await s.svc.proposeAcceptance(declaration.id, AGENT);
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ intentId, type: ISMS_SOA_INTENT, requiresContentPreview: true });
    expect(s.store.declarations.rows.get(declaration.id)?.status).toBe('proposed');
    await expect(s.svc.decideDeclaration(declaration.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const ok = await s.svc.decideDeclaration(declaration.id, true, HUMAN);
    expect(ok).toMatchObject({ status: 'accepted', acceptedBy: HUMAN.id });
    await expect(s.svc.decideDeclaration(declaration.id, true, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.upsertEntry(impl(declaration.id, 'A.5.2'), HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('wpisy: kontrola stosowana albo wylaczona z powodem; zly identyfikator odrzucony; powtorzenie nadpisuje', async () => {
    const s = setup();
    const { declaration: d } = await s.svc.createDeclaration(HUMAN);
    await expect(s.svc.upsertEntry({ declarationId: d.id, controlRef: 'A.9.1', applicable: true, implementation: 'planned' }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.upsertEntry({ declarationId: d.id, controlRef: 'A.5.1', applicable: false }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.upsertEntry({ declarationId: d.id, controlRef: 'A.5.1', applicable: true }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.upsertEntry({ declarationId: d.id, controlRef: 'A.5.1', applicable: true, implementation: 'planned', exclusionReason: 'not_in_scope' }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    const a = await s.svc.upsertEntry({ declarationId: d.id, controlRef: 'A.5.1', applicable: true, implementation: 'planned' }, HUMAN);
    const b = await s.svc.upsertEntry({ declarationId: d.id, controlRef: 'A.5.1', applicable: false, exclusionReason: 'not_in_scope' }, HUMAN);
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(s.store.entries.rows.size).toBe(1);
    expect(b.entry).toMatchObject({ applicable: false, implementation: null, exclusionReason: 'not_in_scope' });
  });

  it('jedna otwarta wersja naraz; nowa wersja kopiuje wpisy zaakceptowanej; zwrot wraca do roboczej', async () => {
    const s = setup();
    const { declaration: d1 } = await s.svc.createDeclaration(HUMAN);
    await expect(s.svc.createDeclaration(HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.upsertEntry(impl(d1.id), HUMAN);
    await s.svc.proposeAcceptance(d1.id, HUMAN);
    expect((await s.svc.decideDeclaration(d1.id, false, HUMAN)).status).toBe('draft');
    await s.svc.proposeAcceptance(d1.id, HUMAN);
    await s.svc.decideDeclaration(d1.id, true, HUMAN);
    const { declaration: d2, copied } = await s.svc.createDeclaration(HUMAN);
    expect(d2.version).toBe(2);
    expect(copied).toBe(1);
    expect(s.store.entries.rows.size).toBe(2);
  });
});

describe('ISMS: BCP/DR i testy planow', () => {
  const plan = { kind: 'bcp', title: 'BCP biuro', rtoClass: 'tier2', ownerRef: OWNER };

  it('plan idempotentny, walidacja interwalu i aktywa', async () => {
    const s = setup();
    const a = await s.svc.registerPlan(plan, HUMAN);
    expect((await s.svc.registerPlan(plan, HUMAN)).created).toBe(false);
    expect(a.plan.testIntervalDays).toBe(365);
    await expect(s.svc.registerPlan({ ...plan, title: 'inny', testIntervalDays: 5 }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.registerPlan({ ...plan, title: 'inny', rtoClass: 'tier9' }, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.registerPlan({ ...plan, title: 'inny', assetId: '00000000-0000-4000-8000-00000000ffff' }, HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('test: termin nie w przeszlosci, idempotentny; wynik tylko czlowiek, ostateczny, nie z przyszlosci', async () => {
    const s = setup();
    const { plan: p } = await s.svc.registerPlan(plan, HUMAN);
    await expect(s.svc.scheduleTest(p.id, '2026-12-05', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.scheduleTest(p.id, '2026-02-30', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    const t1 = await s.svc.scheduleTest(p.id, '2026-12-10', AGENT);
    expect((await s.svc.scheduleTest(p.id, '2026-12-10', AGENT)).created).toBe(false);
    expect(t1.test.status).toBe('planned');
    await expect(s.svc.recordTestResult(t1.test.id, true, '2026-12-06', AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.recordTestResult(t1.test.id, true, '2026-12-07', HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    const done = await s.svc.recordTestResult(t1.test.id, true, '2026-12-06', HUMAN);
    expect(done).toMatchObject({ status: 'passed', executedBy: HUMAN.id });
    await expect(s.svc.recordTestResult(t1.test.id, false, '2026-12-06', HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.cancelTest(t1.test.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.recordTestResult('00000000-0000-4000-8000-00000000ffff', true, '2026-12-06', HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('duePlans: nigdy nie testowany, ostatni nieudany, po terminie; swiezy udany nie jest wymagany', async () => {
    const s = setup();
    const { plan: p } = await s.svc.registerPlan({ ...plan, testIntervalDays: 30 }, HUMAN);
    expect((await s.svc.duePlans()).map((x) => x.reason)).toEqual(['never_tested']);
    const t = await s.svc.scheduleTest(p.id, '2026-12-06', HUMAN);
    await s.svc.recordTestResult(t.test.id, false, '2026-12-06', HUMAN);
    expect((await s.svc.duePlans()).map((x) => x.reason)).toEqual(['last_failed']);
    const t2 = await s.svc.scheduleTest(p.id, '2026-12-07', HUMAN);
    s.clock.set(new Date('2026-12-07T10:00:00Z'));
    await s.svc.recordTestResult(t2.test.id, true, '2026-12-07', HUMAN);
    expect(await s.svc.duePlans()).toEqual([]);
    s.clock.set(new Date('2027-01-06T10:00:00Z'));
    expect((await s.svc.duePlans()).map((x) => x.reason)).toEqual(['overdue']);
  });
});

describe('ISMS: trasy, wire, definicje', () => {
  const mk = (role: 'admin' | 'viewer' | 'compliance' | null, enabled = true) => {
    const s = setup();
    const app = Fastify();
    registerIsmsRoutes(app, { ...(enabled ? { service: s.svc } : {}), authenticate: async () => (role ? { id: HUMAN.id, role } : undefined) });
    return { app, s };
  };
  const body = { kind: 'hardware', title: 'Serwer plikow', ownerRef: OWNER, classification: 'internal' };

  it('401 bez uwierzytelnienia, 403 dla viewer, 409 gdy modul wylaczony', { timeout: 60000 }, async () => {
    expect((await mk(null).app.inject({ method: 'POST', url: '/api/v1/isms/assets', payload: body })).statusCode).toBe(401);
    expect((await mk('viewer').app.inject({ method: 'POST', url: '/api/v1/isms/assets', payload: body })).statusCode).toBe(403);
    expect((await mk('viewer').app.inject({ method: 'GET', url: '/api/v1/isms/plans/due' })).statusCode).toBe(403);
    expect((await mk('compliance').app.inject({ method: 'POST', url: '/api/v1/isms/assets', payload: body })).statusCode).toBe(403);
    const off = await mk('admin', false).app.inject({ method: 'POST', url: '/api/v1/isms/assets', payload: body });
    expect(off.statusCode).toBe(409);
    expect(off.json().code).toBe('ISMS_DISABLED');
  });

  it('admin rejestruje aktywo (idempotentnie), zle dane = 400, compliance czyta', { timeout: 60000 }, async () => {
    const { app } = mk('admin');
    const a = await app.inject({ method: 'POST', url: '/api/v1/isms/assets', payload: body });
    expect(a.statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/isms/assets', payload: body })).json().created).toBe(false);
    expect((await app.inject({ method: 'POST', url: '/api/v1/isms/assets', payload: { ...body, kind: 'x' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/isms/assets/retire', payload: { assetId: '00000000-0000-4000-8000-00000000ffff' } })).statusCode).toBe(404);
    expect((await mk('compliance').app.inject({ method: 'GET', url: '/api/v1/isms/plans/due' })).statusCode).toBe(200);
  });

  it('wire: domyslnie wylaczony, wlaczany ISMS_ENABLED=1', () => {
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date('2026-12-06T10:00:00Z')), inbox: new FakeInboxSink(), audit: new FakeAuditSink() };
    expect(isIsmsEnabled({})).toBe(false);
    expect(wireIsms({ ...base, env: {} })).toBeUndefined();
    expect(wireIsms({ ...base, env: { ISMS_ENABLED: '1' } })?.service).toBeInstanceOf(IsmsService);
  });

  it('PgRepo: parametryzowane SQL, daty jako RRRR-MM-DD, odrzuca zla nazwe tabeli', async () => {
    const calls: { sql: string; params: unknown[] }[] = [];
    const db = { query: async (sql: string, params: unknown[] = []) => (calls.push({ sql, params }), { rows: [{ id: 'x', planned_on: new Date('2026-12-10T00:00:00Z'), created_at: new Date('2026-12-06T10:00:00Z') }] }) };
    const repo = new PgRepo<{ id: string; plannedOn: string; createdAt: string }>(db, 'isms_plan_tests', ['plannedOn']);
    const r = await repo.insert({ id: 'x', plannedOn: '2026-12-10', createdAt: '2026-12-06T10:00:00.000Z' });
    expect(r.row.plannedOn).toBe('2026-12-10');
    expect(calls[0]?.sql).toContain('planned_on');
    expect(calls[0]?.sql).not.toContain('2026-12-10');
    expect(() => new PgRepo(db, 'x; DROP TABLE y')).toThrow();
  });

  it('proces ma jeden krok approval na intent.isms.soa_accept; agent tylko z allowlisty narzedzi', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/isms-review.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval')).toEqual([{ id: 'approval', kind: 'approval', zone: 'critical', intent_type: ISMS_SOA_INTENT }]);
    const a = parse(readFileSync(resolve(ROOT, 'agents/isms/isms-assessor.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
    for (const t of a.tools) expect(['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric']).toContain(t);
  });
});
