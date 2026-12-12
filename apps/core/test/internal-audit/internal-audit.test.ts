import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakeControlRefPort } from '../../src/internal-audit/ports.js';
import { registerInternalAuditRoutes } from '../../src/internal-audit/routes.js';
import { LUMERA_AUDITS, LUMERA_FINDINGS } from '../../src/internal-audit/seed.js';
import { InternalAuditService, isIsoDate, type IaActor } from '../../src/internal-audit/service.js';
import { InMemoryInternalAuditStore } from '../../src/internal-audit/store.js';
import { IA_CLOSE_FINDING_INTENT, IA_FINAL_REPORT_INTENT } from '../../src/internal-audit/types.js';
import { createInternalAudit, isInternalAuditEnabled } from '../../src/internal-audit/wire.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN: IaActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AUDITOR = '00000000-0000-4000-8000-0000000000a3';
const EXEC: IaActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000b2' };
const AGENT: IaActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000000373' };
const CONTROL = '55555555-5555-4555-8555-555555555555';
const DAY = 86_400_000;
const A0 = LUMERA_AUDITS[0]!;
const F0 = LUMERA_FINDINGS[0]!;
const F2 = LUMERA_FINDINGS[2]!;

function setup() {
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const store = new InMemoryInternalAuditStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const ports = { controls: new FakeControlRefPort() };
  ports.controls.items.set(CONTROL, { ownerId: EXEC.id });
  let n = 0;
  const svc = new InternalAuditService({ clock, store, inbox, audit, ports, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, ports, svc };
}
type S = ReturnType<typeof setup>;
async function started(s: S, i = 0) {
  const a = LUMERA_AUDITS[i]!;
  const { audit } = await s.svc.planAudit({ title: a.title, scope: a.scope, auditorId: AUDITOR, plannedFor: '2026-12-15' }, AGENT);
  return s.svc.startAudit(audit.id, HUMAN);
}
async function finding(s: S, auditId: string, f = F0) {
  return (await s.svc.recordFinding(auditId, f.title, f.severity, AGENT)).finding;
}
async function readyHigh(s: S) {
  const au = await started(s);
  const f = await finding(s, au.id);
  const { action } = await s.svc.addAction(f.id, F0.action, EXEC.id, '2026-12-20', AGENT);
  return { au, f, action };
}

describe('internal-audit: plan', () => {
  it('daty: poprawne i bledne (kalendarz, przestepny)', () => {
    expect(isIsoDate('2028-02-29')).toBe(true);
    for (const bad of ['2027-02-29', '2026-13-01', '2026-00-10', '2026-12-32', '26-12-01', '', null, 20261201]) expect(isIsoDate(bad)).toBe(false);
  });
  it('plan idempotentny po (tytul, data); inna data to nowy audyt', async () => {
    const s = setup();
    const a = (await s.svc.planAudit({ title: A0.title, scope: A0.scope, auditorId: AUDITOR, plannedFor: '2026-12-15' }, AGENT)).audit;
    const b = await s.svc.planAudit({ title: ` ${A0.title.toUpperCase()} `, scope: 'inny', auditorId: AUDITOR, plannedFor: '2026-12-15' }, AGENT);
    expect(b.created).toBe(false);
    expect(b.audit.id).toBe(a.id);
    expect((await s.svc.planAudit({ title: A0.title, scope: A0.scope, auditorId: AUDITOR, plannedFor: '2027-03-15' }, AGENT)).created).toBe(true);
    expect((await s.svc.plan()).map((x) => x.plannedFor)).toEqual(['2026-12-15', '2027-03-15']);
  });
  it('bledne dane odrzucone; niezaleznosc audytora; brak kontroli', async () => {
    const s = setup();
    const ok = { title: 't', scope: 's', auditorId: AUDITOR, plannedFor: '2026-12-15' };
    for (const bad of [{ title: ' ' }, { title: 'x'.repeat(201) }, { scope: '' }, { scope: 'x'.repeat(501) }, { auditorId: '' }, { plannedFor: '2026-02-30' }]) {
      await expect(s.svc.planAudit({ ...ok, ...bad }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    }
    await expect(s.svc.planAudit({ ...ok, controlId: 'brak' }, AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(s.svc.planAudit({ ...ok, controlId: CONTROL, auditorId: EXEC.id }, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.planAudit({ ...ok, controlId: CONTROL }, AGENT)).created).toBe(true);
  });
  it('start tylko czlowiek, idempotentny; ustalenia tylko w audycie w toku', async () => {
    const s = setup();
    const { audit } = await s.svc.planAudit({ title: 't', scope: 's', auditorId: AUDITOR, plannedFor: '2026-12-15' }, AGENT);
    await expect(s.svc.startAudit(audit.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.recordFinding(audit.id, 'x', 'low', AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    const st = await s.svc.startAudit(audit.id, HUMAN);
    expect((await s.svc.startAudit(audit.id, HUMAN)).updatedAt).toBe(st.updatedAt);
    await expect(s.svc.startAudit('brak', HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('internal-audit: ustalenia i dzialania', () => {
  it('ustalenie idempotentne, bledne dane odrzucone', async () => {
    const s = setup();
    const au = await started(s);
    const a = await s.svc.recordFinding(au.id, F0.title, 'high', AGENT);
    const b = await s.svc.recordFinding(au.id, F0.title.toUpperCase(), 'low', AGENT);
    expect(b.created).toBe(false);
    expect(b.finding.id).toBe(a.finding.id);
    await expect(s.svc.recordFinding(au.id, ' ', 'low', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordFinding(au.id, 'x', 'krytyczny' as never, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordFinding('brak', 'x', 'low', AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('dzialanie: idempotentne, termin nie w przeszlosci, zla data/opis/odpowiedzialny', async () => {
    const s = setup();
    const au = await started(s);
    const f = await finding(s, au.id);
    const a = await s.svc.addAction(f.id, F0.action, EXEC.id, '2026-12-01', AGENT);
    expect(a.created).toBe(true);
    expect((await s.svc.addAction(f.id, F0.action.toUpperCase(), EXEC.id, '2026-12-30', AGENT)).created).toBe(false);
    await expect(s.svc.addAction(f.id, 'inne', EXEC.id, '2026-11-30', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addAction(f.id, 'inne', EXEC.id, '2026-02-30', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addAction(f.id, '', EXEC.id, '2026-12-30', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addAction(f.id, 'inne', '', '2026-12-30', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addAction('brak', 'inne', EXEC.id, '2026-12-30', AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('wykonanie dzialania tylko czlowiek, idempotentne; follow-up zalegle po terminie', async () => {
    const s = setup();
    const { action } = await readyHigh(s);
    await expect(s.svc.completeAction(action.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await s.svc.overdueActions()).toHaveLength(0);
    s.clock.advance(30 * DAY);
    expect((await s.svc.overdueActions()).map((a) => a.id)).toEqual([action.id]);
    const d = await s.svc.completeAction(action.id, EXEC);
    expect(d.status).toBe('done');
    expect((await s.svc.completeAction(action.id, EXEC)).updatedAt).toBe(d.updatedAt);
    expect(await s.svc.overdueActions()).toHaveLength(0);
    await expect(s.svc.completeAction('brak', EXEC)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('internal-audit: zamkniecie ustalen (tylko czlowiek)', () => {
  it('agent nie zamyka; brak dzialan lub niewykonane dzialania blokuja; wykonawca nie zamyka (cztery oczy)', async () => {
    const s = setup();
    const au = await started(s);
    const f = await finding(s, au.id);
    await expect(s.svc.closeFinding(f.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.closeFinding(f.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.proposeCloseFinding(f.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    const { action } = await s.svc.addAction(f.id, F0.action, EXEC.id, '2026-12-20', AGENT);
    await expect(s.svc.closeFinding(f.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.completeAction(action.id, EXEC);
    await expect(s.svc.closeFinding(f.id, EXEC)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const { intentId } = await s.svc.proposeCloseFinding(f.id, AGENT);
    expect(intentId).toBeTruthy();
    expect(s.inbox.items.filter((i) => i.type === IA_CLOSE_FINDING_INTENT)).toHaveLength(1);
    const c = await s.svc.closeFinding(f.id, HUMAN);
    expect(c.status).toBe('closed');
    expect(c.closedBy).toBe(HUMAN.id);
    expect((await s.svc.closeFinding(f.id, HUMAN)).updatedAt).toBe(c.updatedAt);
    await expect(s.svc.addAction(f.id, 'nowe', EXEC.id, '2026-12-30', AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.proposeCloseFinding(f.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('ustalenie o niskiej wadze moze byc zamkniete bez dzialan; otwarte sortowane wagą', async () => {
    const s = setup();
    const au = await started(s);
    const low = (await s.svc.recordFinding(au.id, 'Drobna uwaga formalna', 'low', AGENT)).finding;
    const hi = await finding(s, au.id);
    const mid = await finding(s, au.id, F2);
    expect((await s.svc.openFindings()).map((f) => f.id)).toEqual([hi.id, mid.id, low.id]);
    expect((await s.svc.closeFinding(low.id, HUMAN)).status).toBe('closed');
    expect((await s.svc.openFindings()).map((f) => f.id)).toEqual([hi.id, mid.id]);
  });
});

describe('internal-audit: raport', () => {
  it('szkic: agent moze, intent raportu koncowego raz, odswiezenie szkicu, tresc z ustalen', async () => {
    const s = setup();
    const { au, f } = await readyHigh(s);
    const d = await s.svc.draftReport(au.id, AGENT);
    expect(d.report.status).toBe('draft');
    expect(d.report.body).toContain(F0.title);
    expect(d.report.body).toContain(F0.action);
    expect(d.intentId).not.toBeNull();
    await finding(s, au.id, F2);
    const d2 = await s.svc.draftReport(au.id, AGENT);
    expect(d2.intentId).toBeNull();
    expect(d2.report.body).toContain(F2.title);
    expect(s.inbox.items.filter((i) => i.type === IA_FINAL_REPORT_INTENT)).toHaveLength(1);
    expect(f.id).toBeTruthy();
  });
  it('raport koncowy: agent FORBIDDEN, bez szkicu CONFLICT, z otwartym ustaleniem CONFLICT, po zamknieciu OK i niezmienny', async () => {
    const s = setup();
    const { au, f, action } = await readyHigh(s);
    await expect(s.svc.finalizeReport(au.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.draftReport(au.id, AGENT);
    await expect(s.svc.finalizeReport(au.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.finalizeReport(au.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.completeAction(action.id, EXEC);
    await s.svc.closeFinding(f.id, HUMAN);
    const fin = await s.svc.finalizeReport(au.id, HUMAN);
    expect(fin.status).toBe('final');
    expect(fin.finalBy).toBe(HUMAN.id);
    expect((await s.svc.finalizeReport(au.id, HUMAN)).updatedAt).toBe(fin.updatedAt);
    expect(s.store.audits.get(au.id)?.status).toBe('reported');
    await expect(s.svc.draftReport(au.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.recordFinding(au.id, 'pozna uwaga', 'low', AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await s.svc.report(au.id))?.status).toBe('final');
  });
  it('audyt bez ustalen: pusty raport mozna zatwierdzic; szkic dla audytu niezaczetego CONFLICT', async () => {
    const s = setup();
    const { audit } = await s.svc.planAudit({ title: 't', scope: 's', auditorId: AUDITOR, plannedFor: '2026-12-15' }, AGENT);
    await expect(s.svc.draftReport(audit.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.startAudit(audit.id, HUMAN);
    const d = await s.svc.draftReport(audit.id, AGENT);
    expect(d.report.body).toContain('Liczba ustaleń: 0');
    expect((await s.svc.finalizeReport(audit.id, HUMAN)).status).toBe('final');
  });
});

describe('internal-audit: trasy, wire i artefakty', () => {
  async function app(role: 'admin' | 'approver' | 'viewer' | 'compliance' | undefined, enabled = true) {
    const s = setup();
    const f = Fastify();
    registerInternalAuditRoutes(f, { service: enabled ? s.svc : undefined, authenticate: async () => (role ? { id: HUMAN.id, role } : undefined) });
    return { f, s };
  }
  it('401, viewer czyta ale nie zapisuje, wylaczony 409', async () => {
    expect((await (await app(undefined)).f.inject({ method: 'GET', url: '/api/v1/internal-audit/plan' })).statusCode).toBe(401);
    const v = await app('viewer');
    expect((await v.f.inject({ method: 'POST', url: '/api/v1/internal-audit/audits', payload: {} })).statusCode).toBe(403);
    expect((await v.f.inject({ method: 'GET', url: '/api/v1/internal-audit/plan' })).statusCode).toBe(200);
    expect((await (await app('admin', false)).f.inject({ method: 'GET', url: '/api/v1/internal-audit/plan' })).statusCode).toBe(409);
  });
  it('przeplyw przez trasy: plan, start, ustalenie, 400/404/409', async () => {
    const a = await app('approver');
    const p = '/api/v1/internal-audit';
    expect((await a.f.inject({ method: 'POST', url: `${p}/audits`, payload: { title: 't', scope: 's', auditorId: AUDITOR, plannedFor: 'zla' } })).statusCode).toBe(400);
    const r = await a.f.inject({ method: 'POST', url: `${p}/audits`, payload: { title: A0.title, scope: A0.scope, auditorId: AUDITOR, plannedFor: '2026-12-15' } });
    const id = (r.json() as { audit: { id: string } }).audit.id;
    expect((await a.f.inject({ method: 'POST', url: `${p}/findings`, payload: { auditId: id, title: F0.title, severity: 'high' } })).statusCode).toBe(409);
    expect((await a.f.inject({ method: 'POST', url: `${p}/start`, payload: { auditId: id } })).statusCode).toBe(200);
    expect((await a.f.inject({ method: 'POST', url: `${p}/findings`, payload: { auditId: id, title: F0.title, severity: 'high' } })).statusCode).toBe(200);
    expect((await a.f.inject({ method: 'POST', url: `${p}/start`, payload: { auditId: 'brak' } })).statusCode).toBe(404);
    expect((await a.f.inject({ method: 'GET', url: `${p}/report?auditId=${id}` })).statusCode).toBe(404);
    expect((await a.f.inject({ method: 'GET', url: `${p}/report` })).statusCode).toBe(400);
    expect((await a.f.inject({ method: 'GET', url: `${p}/open-findings` })).statusCode).toBe(200);
  });
  it('modul domyslnie wylaczony flaga env', () => {
    const s = setup();
    const base = { db: { query: async () => ({ rows: [] }) }, clock: s.clock, inbox: s.inbox, audit: s.audit, ports: s.ports, store: s.store };
    expect(isInternalAuditEnabled({})).toBe(false);
    expect(createInternalAudit({ ...base, env: {} })).toBeUndefined();
    expect(createInternalAudit({ ...base, env: { AUDIT_ENABLED: '1' } })?.service).toBeInstanceOf(InternalAuditService);
    expect(createInternalAudit({ ...base, env: { INTERNAL_AUDIT_ENABLED: '1' } })?.service).toBeInstanceOf(InternalAuditService);
  });
  it('proces: zamkniecie ustalen i raport koncowy to zatwierdzenia czlowieka; agenci autonomia 1 bez platnosci', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/internal-audit.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval').map((x) => x.intent_type)).toEqual(['intent.internal_audit.close_finding', 'intent.internal_audit.final_report']);
    for (const f of ['audit-planner', 'finding-tracker']) {
      const a = parse(readFileSync(resolve(ROOT, `agents/internal-audit/${f}.yaml`), 'utf8')) as { max_autonomy: number; tools: string[] };
      expect(a.max_autonomy).toBe(1);
      expect(a.tools).not.toContain('execute_payment');
    }
    expect(LUMERA_AUDITS).toHaveLength(3);
    expect(LUMERA_FINDINGS).toHaveLength(4);
  });
});
