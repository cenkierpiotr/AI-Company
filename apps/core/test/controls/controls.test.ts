import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakeRiskRefPort } from '../../src/controls/ports.js';
import { registerControlsRoutes } from '../../src/controls/routes.js';
import { LUMERA_CONTROLS } from '../../src/controls/seed.js';
import { ControlsError, ControlsService, type ControlsActor } from '../../src/controls/service.js';
import { InMemoryControlsStore } from '../../src/controls/store.js';
import { CONTROL_ACTIVATE_INTENT, CONTROL_DEFICIENCY_INTENT } from '../../src/controls/types.js';
import { createControls, isControlsEnabled } from '../../src/controls/wire.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN: ControlsActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const OWNER: ControlsActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000b2' };
const AGENT: ControlsActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000000360' };
const RISK1 = '44444444-4444-4444-8444-444444444441';
const RISK2 = '44444444-4444-4444-8444-444444444442';
const RISK_CLOSED = '44444444-4444-4444-8444-444444444443';
const DAY = 86_400_000;

function setup() {
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const store = new InMemoryControlsStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const ports = { risks: new FakeRiskRefPort() };
  ports.risks.open.add(RISK1);
  ports.risks.open.add(RISK2);
  ports.risks.closed.add(RISK_CLOSED);
  let n = 0;
  const svc = new ControlsService({ clock, store, inbox, audit, ports, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, ports, svc };
}
const seed0 = LUMERA_CONTROLS[0]!;
async function ctl(s: ReturnType<typeof setup>, i = 0, activate = true) {
  const c = LUMERA_CONTROLS[i]!;
  const { control } = await s.svc.registerControl({ title: c.title, objective: c.objective, ownerId: OWNER.id, kind: c.kind, frequency: c.frequency }, AGENT);
  return activate ? s.svc.activate(control.id, HUMAN) : control;
}

describe('controls: rejestr i aktywacja', () => {
  it('rejestracja idempotentna, szkic wysyla intent aktywacji tylko raz', async () => {
    const s = setup();
    const a = await ctl(s, 0, false);
    const b = await s.svc.registerControl({ title: `  ${seed0.title.toUpperCase()} `, objective: 'x', ownerId: OWNER.id, kind: 'preventive', frequency: 'monthly' }, AGENT);
    expect(b.created).toBe(false);
    expect(b.control.id).toBe(a.id);
    expect(a.status).toBe('draft');
    expect(s.inbox.items.filter((i) => i.type === CONTROL_ACTIVATE_INTENT)).toHaveLength(1);
  });

  it('dane niepoprawne odrzucone', async () => {
    const s = setup();
    const ok = { title: 't', objective: 'o', ownerId: OWNER.id, kind: 'preventive' as const, frequency: 'monthly' as const };
    for (const bad of [{ title: '  ' }, { title: 'x'.repeat(201) }, { objective: '' }, { objective: 'x'.repeat(501) }, { ownerId: '' }, { kind: 'zly' as never }, { frequency: 'weekly' as never }]) {
      await expect(s.svc.registerControl({ ...ok, ...bad }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    }
    expect(s.store.controls.size).toBe(0);
  });

  it('aktywacja: agent FORBIDDEN, wlasciciel FORBIDDEN, inny czlowiek OK, powtorka idempotentna', async () => {
    const s = setup();
    const c = await ctl(s, 0, false);
    await expect(s.svc.activate(c.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.activate(c.id, OWNER)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const a = await s.svc.activate(c.id, HUMAN);
    expect(a.status).toBe('active');
    expect(a.approvedBy).toBe(HUMAN.id);
    expect((await s.svc.activate(c.id, HUMAN)).updatedAt).toBe(a.updatedAt);
    await expect(s.svc.activate('brak', HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('wycofanie tylko czlowiek; wycofanej kontroli nie da sie testowac ani wiazac', async () => {
    const s = setup();
    const c = await ctl(s);
    await expect(s.svc.retire(c.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await s.svc.retire(c.id, HUMAN);
    await expect(s.svc.recordTest(c.id, 'effective', null, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.linkRisk(c.id, RISK1, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('controls: testy skutecznosci', () => {
  it('nieaktywna kontrola nie jest testowana, zle dane odrzucone', async () => {
    const s = setup();
    const d = await ctl(s, 0, false);
    await expect(s.svc.recordTest(d.id, 'effective', null, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    const c = await ctl(s, 1);
    await expect(s.svc.recordTest(c.id, 'bogus' as never, null, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordTest(c.id, 'effective', '', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordTest(c.id, 'effective', 'x'.repeat(201), AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('wynik effective bez alarmu, partial i ineffective do inboxu, historia od najnowszego', async () => {
    const s = setup();
    const c = await ctl(s);
    await s.svc.recordTest(c.id, 'effective', 'doc-1', AGENT);
    expect(s.inbox.items.filter((i) => i.type === CONTROL_DEFICIENCY_INTENT)).toHaveLength(0);
    s.clock.advance(DAY);
    await s.svc.recordTest(c.id, 'ineffective', null, AGENT);
    s.clock.advance(DAY);
    await s.svc.recordTest(c.id, 'partial', null, AGENT);
    expect(s.inbox.items.filter((i) => i.type === CONTROL_DEFICIENCY_INTENT)).toHaveLength(2);
    expect((await s.svc.testHistory(c.id)).map((t) => t.result)).toEqual(['partial', 'ineffective', 'effective']);
  });

  it('testy zalegle: nigdy nietestowana i po oknie czestotliwosci, swiezo przetestowana nie', async () => {
    const s = setup();
    const m = await ctl(s, 1); // monthly
    const a = await ctl(s, 3); // annual
    expect((await s.svc.overdueTests()).map((c) => c.id).sort()).toEqual([a.id, m.id].sort());
    await s.svc.recordTest(m.id, 'effective', null, AGENT);
    await s.svc.recordTest(a.id, 'effective', null, AGENT);
    expect(await s.svc.overdueTests()).toHaveLength(0);
    s.clock.advance(40 * DAY);
    expect((await s.svc.overdueTests()).map((c) => c.id)).toEqual([m.id]);
    await ctl(s, 2, false); // szkic nie liczy sie jako zalegly
    expect(await s.svc.overdueTests()).toHaveLength(1);
  });
});

describe('controls: powiazania i macierz', () => {
  it('powiazanie idempotentne, nieistniejace ryzyko NOT_FOUND, puste id INVALID', async () => {
    const s = setup();
    const c = await ctl(s);
    expect((await s.svc.linkRisk(c.id, RISK1, AGENT)).created).toBe(true);
    expect((await s.svc.linkRisk(c.id, RISK1, AGENT)).created).toBe(false);
    expect(s.store.links).toHaveLength(1);
    await expect(s.svc.linkRisk(c.id, 'brak', AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(s.svc.linkRisk(c.id, '', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    expect((await s.svc.linkRisk(c.id, RISK_CLOSED, AGENT)).created).toBe(true);
  });

  it('macierz: ryzyko bez kontroli, z nietestowana, z nieskuteczna i ze skuteczna kontrola (fail closed)', async () => {
    const s = setup();
    const c1 = await ctl(s, 0);
    const c2 = await ctl(s, 1);
    await s.svc.linkRisk(c1.id, RISK1, AGENT);
    await s.svc.linkRisk(c2.id, RISK1, AGENT);
    expect(await s.svc.uncoveredRisks()).toEqual([RISK1, RISK2]);
    await s.svc.recordTest(c1.id, 'ineffective', null, AGENT);
    expect(await s.svc.uncoveredRisks()).toEqual([RISK1, RISK2]);
    s.clock.advance(DAY);
    await s.svc.recordTest(c2.id, 'effective', null, AGENT);
    expect(await s.svc.uncoveredRisks()).toEqual([RISK2]);
    const row = (await s.svc.matrix()).find((r) => r.riskId === RISK1);
    expect(row?.controls).toHaveLength(2);
    // ostatni test decyduje: po nieskutecznym tescie ryzyko znow nieobjete
    s.clock.advance(DAY);
    await s.svc.recordTest(c2.id, 'partial', null, AGENT);
    expect(await s.svc.uncoveredRisks()).toEqual([RISK1, RISK2]);
    // wycofana kontrola nie pokrywa
    await s.svc.recordTest(c2.id, 'effective', null, AGENT);
    await s.svc.retire(c2.id, HUMAN);
    expect(await s.svc.uncoveredRisks()).toEqual([RISK1, RISK2]);
  });
});

describe('controls: trasy, wire i artefakty', () => {
  async function app(role: 'admin' | 'approver' | 'viewer' | 'compliance' | undefined, enabled = true) {
    const s = setup();
    const f = Fastify();
    registerControlsRoutes(f, { service: enabled ? s.svc : undefined, authenticate: async () => (role ? { id: HUMAN.id, role } : undefined) });
    return { f, s };
  }
  it('401 bez uwierzytelnienia, viewer czyta ale nie zapisuje, wylaczony = 409', async () => {
    expect((await (await app(undefined)).f.inject({ method: 'GET', url: '/api/v1/controls/matrix' })).statusCode).toBe(401);
    const v = await app('viewer');
    expect((await v.f.inject({ method: 'POST', url: '/api/v1/controls/register', payload: { title: 'x' } })).statusCode).toBe(403);
    expect((await v.f.inject({ method: 'GET', url: '/api/v1/controls/matrix' })).statusCode).toBe(200);
    expect((await (await app('admin', false)).f.inject({ method: 'GET', url: '/api/v1/controls/list' })).statusCode).toBe(409);
  });
  it('rejestracja, aktywacja i test przez trase; zle dane 400, brak 404, wlasciciel 403', async () => {
    const a = await app('approver');
    const bad = await a.f.inject({ method: 'POST', url: '/api/v1/controls/register', payload: { title: 'x', objective: 'o', ownerId: OWNER.id, kind: 'zly', frequency: 'monthly' } });
    expect(bad.statusCode).toBe(400);
    const reg = await a.f.inject({ method: 'POST', url: '/api/v1/controls/register', payload: { title: seed0.title, objective: seed0.objective, ownerId: OWNER.id, kind: 'preventive', frequency: 'quarterly' } });
    const id = (reg.json() as { control: { id: string } }).control.id;
    expect((await a.f.inject({ method: 'POST', url: '/api/v1/controls/tests', payload: { controlId: id, result: 'effective' } })).statusCode).toBe(409);
    expect((await a.f.inject({ method: 'POST', url: '/api/v1/controls/activate', payload: { controlId: id } })).statusCode).toBe(200);
    expect((await a.f.inject({ method: 'POST', url: '/api/v1/controls/tests', payload: { controlId: id, result: 'effective' } })).statusCode).toBe(200);
    expect((await a.f.inject({ method: 'POST', url: '/api/v1/controls/activate', payload: { controlId: 'brak' } })).statusCode).toBe(404);
    expect((await a.f.inject({ method: 'GET', url: '/api/v1/controls/history' })).statusCode).toBe(400);
  });
  it('modul domyslnie wylaczony flaga env', () => {
    const s = setup();
    const base = { db: { query: async () => ({ rows: [] }) }, clock: s.clock, inbox: s.inbox, audit: s.audit, ports: s.ports, store: s.store };
    expect(isControlsEnabled({})).toBe(false);
    expect(createControls({ ...base, env: {} })).toBeUndefined();
    expect(createControls({ ...base, env: { CONTROLS_ENABLED: '1' } })?.service).toBeInstanceOf(ControlsService);
  });
  it('proces konczy sie zatwierdzeniem czlowieka, agent autonomia 1 bez platnosci, dane Lumera kompletne', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/controls-testing.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps[proc.steps.length - 1]).toMatchObject({ kind: 'approval', intent_type: 'intent.controls.activate' });
    const a = parse(readFileSync(resolve(ROOT, 'agents/controls/control-tester.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
    expect(a.tools).not.toContain('execute_payment');
    expect(LUMERA_CONTROLS).toHaveLength(6);
    expect(ControlsError).toBeDefined();
  });
});
