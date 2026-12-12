import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import type { MgmtActor } from '../../src/mgmt-kit/index.js';
import { PoliciesService } from '../../src/policies/service.js';
import { InMemoryPoliciesStore } from '../../src/policies/store.js';
import { registerPoliciesRoutes } from '../../src/policies/routes.js';
import { isPoliciesEnabled, wirePolicies } from '../../src/policies/wire.js';
import { FakeEmployeeRoster, POLICIES_PUBLISH_INTENT } from '../../src/policies/types.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN: MgmtActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: MgmtActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000514001' };
const E1 = '11111111-1111-4111-8111-111111111111';
const E2 = '22222222-2222-4222-8222-222222222222';
const OWNER = '33333333-3333-4333-8333-333333333333';
const GHOST = '00000000-0000-4000-8000-00000000ffff';
const emp = (id: string): MgmtActor => ({ kind: 'human', id });

function setup() {
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const store = new InMemoryPoliciesStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const roster = new FakeEmployeeRoster([E1, E2]);
  let n = 0;
  const svc = new PoliciesService({ clock, store, inbox, audit, roster, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, svc, roster };
}
const doc = { code: 'POL-001', kind: 'policy', title: 'Polityka bezpieczenstwa informacji Lumera', ownerRef: OWNER };

async function published(s: ReturnType<typeof setup>, ref = 'policies/pol-001/v1.md') {
  const { doc: d } = await s.svc.registerDocument(doc, HUMAN);
  const { version: v } = await s.svc.draftVersion({ documentId: d.id, contentRef: ref }, AGENT);
  await s.svc.proposePublication(v.id, AGENT);
  await s.svc.decideVersion(v.id, true, HUMAN);
  return { d, v };
}

describe('Polityki: dokumenty i wersje', () => {
  it('rejestracja idempotentna po kodzie; kod zgodny z rodzajem; walidacja', async () => {
    const s = setup();
    const a = await s.svc.registerDocument(doc, AGENT);
    expect((await s.svc.registerDocument(doc, AGENT)).doc.id).toBe(a.doc.id);
    expect(s.store.docs.rows.size).toBe(1);
    await expect(s.svc.registerDocument({ ...doc, code: 'PRC-001' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.registerDocument({ ...doc, code: 'XYZ-1' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.registerDocument({ ...doc, code: 'POL-002', title: ' ' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    expect((await s.svc.registerDocument({ ...doc, code: 'PRC-001', kind: 'procedure' }, AGENT)).created).toBe(true);
  });

  it('jedna otwarta wersja; ten sam odnosnik idempotentny, inny konflikt; zly odnosnik odrzucony', async () => {
    const s = setup();
    const { doc: d } = await s.svc.registerDocument(doc, AGENT);
    const a = await s.svc.draftVersion({ documentId: d.id, contentRef: 'policies/v1.md' }, AGENT);
    expect(a.version.version).toBe(1);
    expect((await s.svc.draftVersion({ documentId: d.id, contentRef: 'policies/v1.md' }, AGENT)).created).toBe(false);
    await expect(s.svc.draftVersion({ documentId: d.id, contentRef: 'policies/inne.md' }, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.draftVersion({ documentId: d.id, contentRef: '../etc/passwd' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.draftVersion({ documentId: GHOST, contentRef: 'a.md' }, AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(s.svc.retireDocument(d.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('publikacja tylko czlowiek (intent.policies.publish); nowa wersja zastepuje poprzednia', async () => {
    const s = setup();
    const { d, v } = await published(s);
    expect(s.inbox.items[0]).toMatchObject({ type: POLICIES_PUBLISH_INTENT, requiresContentPreview: true });
    expect(s.store.versions.rows.get(v.id)).toMatchObject({ status: 'published', publishedBy: HUMAN.id });
    const { version: v2 } = await s.svc.draftVersion({ documentId: d.id, contentRef: 'policies/pol-001/v2.md' }, AGENT);
    expect(v2.version).toBe(2);
    await s.svc.proposePublication(v2.id, AGENT);
    await expect(s.svc.proposePublication(v2.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.decideVersion(v2.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await s.svc.decideVersion(v2.id, true, HUMAN);
    expect(s.store.versions.rows.get(v.id)?.status).toBe('superseded');
    expect(s.store.versions.rows.get(v2.id)?.status).toBe('published');
    await expect(s.svc.decideVersion(v2.id, true, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('zwrot wraca do szkicu; wycofanie dokumentu tylko czlowiek i raz', async () => {
    const s = setup();
    const { doc: d } = await s.svc.registerDocument(doc, AGENT);
    const { version: v } = await s.svc.draftVersion({ documentId: d.id, contentRef: 'a/b.md' }, AGENT);
    await s.svc.proposePublication(v.id, AGENT);
    expect((await s.svc.decideVersion(v.id, false, HUMAN)).status).toBe('draft');
    await s.svc.proposePublication(v.id, AGENT);
    await s.svc.decideVersion(v.id, true, HUMAN);
    await expect(s.svc.retireDocument(d.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.retireDocument(d.id, HUMAN)).status).toBe('retired');
    await expect(s.svc.retireDocument(d.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.draftVersion({ documentId: d.id, contentRef: 'c.md' }, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('Polityki: potwierdzenia pracownikow', () => {
  it('potwierdza tylko sam pracownik (nie agent, nie kto inny), idempotentnie, tylko opublikowana wersja', async () => {
    const s = setup();
    const { d, v } = await published(s);
    await expect(s.svc.acknowledge(v.id, E1, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.acknowledge(v.id, E1, emp(E2))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.acknowledge(v.id, E1, HUMAN)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.acknowledge(v.id, 'ala', emp(E1))).rejects.toMatchObject({ code: 'INVALID' });
    const a = await s.svc.acknowledge(v.id, E1, emp(E1));
    expect(a.ack.acknowledgedOn).toBe('2026-12-06');
    expect((await s.svc.acknowledge(v.id, E1, emp(E1))).created).toBe(false);
    expect(s.store.acks.rows.size).toBe(1);
    const { version: v2 } = await s.svc.draftVersion({ documentId: d.id, contentRef: 'x/v2.md' }, AGENT);
    await expect(s.svc.acknowledge(v2.id, E1, emp(E1))).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.acknowledge(GHOST, E1, emp(E1))).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('oczekujace: aktywni pracownicy bez potwierdzenia; nowa wersja zeruje; pusty roster = pusto', async () => {
    const s = setup();
    const { d, v } = await published(s);
    expect((await s.svc.pendingAcknowledgements(v.id)).employees).toEqual([E1, E2]);
    await s.svc.acknowledge(v.id, E1, emp(E1));
    expect((await s.svc.pendingAcknowledgements(v.id)).employees).toEqual([E2]);
    s.roster.employees = [];
    expect((await s.svc.pendingAcknowledgements(v.id)).employees).toEqual([]);
    s.roster.employees = [E1, E2, E2];
    const { version: v2 } = await s.svc.draftVersion({ documentId: d.id, contentRef: 'x/v2.md' }, AGENT);
    await expect(s.svc.pendingAcknowledgements(v2.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.proposePublication(v2.id, AGENT);
    await s.svc.decideVersion(v2.id, true, HUMAN);
    expect((await s.svc.pendingAcknowledgements(v2.id)).employees).toEqual([E1, E2]);
  });
});

describe('Polityki: trasy, wire, definicje', () => {
  const mk = (role: 'admin' | 'viewer' | 'compliance' | null, enabled = true) => {
    const s = setup();
    const app = Fastify();
    registerPoliciesRoutes(app, { ...(enabled ? { service: s.svc } : {}), authenticate: async () => (role ? { id: HUMAN.id, role } : undefined) });
    return app;
  };
  it('401, 403, 409 gdy wylaczony, 400, 200', { timeout: 60000 }, async () => {
    const post = (a: ReturnType<typeof mk>, url: string, payload: unknown) => a.inject({ method: 'POST', url, payload: payload as object });
    expect((await post(mk(null), '/api/v1/policies/documents', doc)).statusCode).toBe(401);
    expect((await post(mk('viewer'), '/api/v1/policies/documents', doc)).statusCode).toBe(403);
    expect((await post(mk('compliance'), '/api/v1/policies/documents', doc)).statusCode).toBe(403);
    const off = await post(mk('admin', false), '/api/v1/policies/documents', doc);
    expect(off.statusCode).toBe(409);
    expect(off.json().code).toBe('POLICIES_DISABLED');
    const admin = mk('admin');
    expect((await post(admin, '/api/v1/policies/documents', doc)).statusCode).toBe(200);
    expect((await post(admin, '/api/v1/policies/documents', { ...doc, code: 'bad' })).statusCode).toBe(400);
    expect((await post(admin, '/api/v1/policies/versions/decide', { versionId: GHOST })).statusCode).toBe(404);
    expect((await post(admin, '/api/v1/policies/ack', { versionId: GHOST, employeeRef: E1 })).statusCode).toBe(403);
    expect((await mk('compliance').inject({ method: 'GET', url: `/api/v1/policies/versions/pending?versionId=${GHOST}` })).statusCode).toBe(404);
  });

  it('wire: domyslnie wylaczony, wlaczany POLICIES_ENABLED=1', () => {
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date('2026-12-06T10:00:00Z')), inbox: new FakeInboxSink(), audit: new FakeAuditSink() };
    expect(isPoliciesEnabled({})).toBe(false);
    expect(wirePolicies({ ...base, env: {} })).toBeUndefined();
    expect(wirePolicies({ ...base, env: { POLICIES_ENABLED: '1' } })?.service).toBeInstanceOf(PoliciesService);
  });

  it('proces ma jeden krok approval na intent.policies.publish; agent tylko z allowlisty narzedzi', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/policies-publish.yaml'), 'utf8')) as { steps: { kind: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval')).toEqual([{ id: 'approval', kind: 'approval', zone: 'critical', intent_type: POLICIES_PUBLISH_INTENT }]);
    const a = parse(readFileSync(resolve(ROOT, 'agents/policies/policy-steward.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
    for (const t of a.tools) expect(['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric']).toContain(t);
  });
});
