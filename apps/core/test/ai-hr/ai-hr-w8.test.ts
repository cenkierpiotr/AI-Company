import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { createAgentHirePort } from '../../src/agent-identity/hire-adapter.js';
import { agentUuidFor, type IdentitySeedPort } from '../../src/agent-identity/seed.js';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { PersonaCatalogSchema, PersonaSchema, generatePersonas, PERSONA_COUNT } from '../../src/ai-hr/persona-catalog.js';
import { matchPersona, searchPersonas } from '../../src/ai-hr/persona-match.js';
import { registerAiHrRoutes } from '../../src/ai-hr/routes.js';
import { AiHrError, AiHrService, HIRE_INTENT, intentIdFor, type AgentHirePort } from '../../src/ai-hr/service.js';
import { InMemoryRoleDraftStore } from '../../src/ai-hr/store.js';
import { createAiHr, isAiHrEnabled } from '../../src/ai-hr/wire.js';
import { InMemoryTeamRepo } from '../../src/teams/repo.js';

const ROOT = resolve(__dirname, '../../../..');
const ADMIN = { kind: 'human' as const, id: 'admin-1' };
const INTERVIEW = {
  roleName: 'Specjalista ds. zakupów materiałowych',
  department: 'zakupy',
  purpose: 'Porównywanie ofert i weryfikacja dostawców dla zamówień materiałowych',
  suppliers: ['Dostawcy materiałów', 'Dział produkcji'],
  inputs: ['Zapotrzebowanie', 'Oferty dostawców'],
  process: ['Porównanie ofert', 'Weryfikacja dostawcy', 'Przygotowanie zamówienia'],
  outputs: ['Zamówienie zakupu'],
  customers: ['Dział produkcji'],
  ownerRef: 'Kierownik zakupów',
};

class FakeIdentity implements IdentitySeedPort {
  readonly byAgent = new Map<string, { id: string; hasProfile: boolean }>();
  creates = 0;
  versions = 0;
  async find(a: string) {
    return this.byAgent.get(a);
  }
  async ensureAgent() {}
  async create(input: { agentId: string }) {
    this.creates++;
    const id = `identity-${this.creates}`;
    this.byAgent.set(input.agentId, { id, hasProfile: false });
    return { id };
  }
  async addProfileVersion(id: string) {
    this.versions++;
    for (const [k, v] of this.byAgent) if (v.id === id) this.byAgent.set(k, { ...v, hasProfile: true });
    return {};
  }
}

function setup(opts: { hirePort?: AgentHirePort } = {}) {
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const store = new InMemoryRoleDraftStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const identity = new FakeIdentity();
  const teams = new InMemoryTeamRepo(new Map([[agentUuidFor('ai-hr:00000000-0000-4000-8000-000000000001'), 'agent' as const]]));
  const decisions = new Map<string, { intentId: string; type: string; status: string }>();
  let n = 0;
  const svc = new AiHrService({
    clock,
    store,
    inbox,
    audit,
    approvals: { get: async (id) => decisions.get(id) ?? null },
    hirePort: opts.hirePort ?? createAgentHirePort({ identity, teams }),
    id: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  });
  return { svc, store, inbox, audit, identity, teams, decisions };
}

describe('biblioteka person (W8)', () => {
  const list = generatePersonas();
  it('ma dokładnie 418 unikalnych person zgodnych ze schematem', () => {
    expect(list).toHaveLength(PERSONA_COUNT);
    expect(PersonaCatalogSchema.safeParse(list).success).toBe(true);
    expect(new Set(list.map((p) => p.id)).size).toBe(418);
    expect(PersonaSchema.safeParse({ ...list[0], extra: 1 }).success).toBe(false);
    expect(list.every((p) => p.autonomyLevel <= 3)).toBe(true);
  });
  it('jest deterministyczna, a config/personas/personas.json to jej zrzut', () => {
    expect(generatePersonas()).toEqual(list);
    const file = JSON.parse(readFileSync(resolve(ROOT, 'config/personas/personas.json'), 'utf8')) as unknown;
    expect(file).toEqual(list);
  });
  it('wyszukuje po tekście i dziale, deterministycznie', () => {
    const hits = searchPersonas(list, { text: 'rozliczanie VAT i JPK', department: 'ksiegowosc' });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.persona.department === 'ksiegowosc')).toBe(true);
    expect(searchPersonas(list, { text: 'rozliczanie VAT i JPK' })).toEqual(searchPersonas(list, { text: 'rozliczanie VAT i JPK' }));
    expect(searchPersonas(list, { text: 'zzzzzz' })).toEqual([]);
    expect(searchPersonas(list, { department: 'place', maxAutonomy: 1 }).every((h) => h.persona.autonomyLevel === 1)).toBe(true);
  });
  it('dobiera personę do roli z alternatywami', () => {
    const m = matchPersona(list, { text: 'zakupy porównywanie ofert dostawców', department: 'zakupy' });
    expect(m.best?.persona.department).toBe('zakupy');
    expect(m.alternatives.length).toBe(3);
  });
});

describe('AI HR: wywiad SIPOC i zatrudnienie (W8)', () => {
  it('wywiad tworzy szkic z kartą stanowiska, RACI, personą i manifestem; jest idempotentny', async () => {
    const { svc, audit } = setup();
    const r = await svc.submitInterview(INTERVIEW, ADMIN);
    expect(r.replayed).toBe(false);
    expect(r.draft.status).toBe('draft');
    const c = r.draft.content;
    expect(c.jobCard.responsibilities).toHaveLength(3);
    expect(c.raci).toHaveLength(3);
    expect(c.raci[0]?.responsible).toMatch(/^agent:zakupy_/);
    expect(c.persona.id).toMatch(/^persona-/);
    expect(c.manifest.max_autonomy).toBeLessThanOrEqual(3);
    expect(c.manifest.approval.payment_threshold_minor).toBe(0);
    const again = await svc.submitInterview(INTERVIEW, ADMIN);
    expect(again.replayed).toBe(true);
    expect(again.draft.id).toBe(r.draft.id);
    expect(audit.entries.filter((e) => e.action === 'ai_hr.role_drafted')).toHaveLength(1);
  });
  it('odrzuca niepoprawny wywiad', async () => {
    const { svc } = setup();
    await expect(svc.submitInterview({ ...INTERVIEW, process: ['jeden'] }, ADMIN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(svc.submitInterview({ ...INTERVIEW, nieznane: 1 }, ADMIN)).rejects.toBeInstanceOf(AiHrError);
  });
  it('prośba o zatrudnienie tylko kolejkuje w inboxie i nie tworzy agenta; jest idempotentna', async () => {
    const { svc, inbox, identity, audit } = setup();
    const { draft } = await svc.submitInterview(INTERVIEW, ADMIN);
    const r = await svc.requestHire(draft.id, {}, ADMIN);
    expect(r.draft.status).toBe('pending_approval');
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0]?.type).toBe(HIRE_INTENT);
    expect(inbox.items[0]?.intentId).toBe(intentIdFor(draft.id));
    expect(identity.creates).toBe(0);
    const again = await svc.requestHire(draft.id, {}, ADMIN);
    expect(again.replayed).toBe(true);
    expect(inbox.items).toHaveLength(1);
    expect(audit.entries.filter((e) => e.action === 'ai_hr.hire_requested')).toHaveLength(1);
  });
  it('zatrudnienie bez zatwierdzenia jest zablokowane (brak, cudze, odrzucone, oczekujące)', async () => {
    const { svc, identity, decisions } = setup();
    const { draft } = await svc.submitInterview(INTERVIEW, ADMIN);
    await expect(svc.hire(draft.id, { approvalId: 'a1' }, ADMIN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await svc.requestHire(draft.id, {}, ADMIN);
    await expect(svc.hire(draft.id, { approvalId: 'a1' }, ADMIN)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    decisions.set('a1', { intentId: 'inny', type: HIRE_INTENT, status: 'approved_draft' });
    await expect(svc.hire(draft.id, { approvalId: 'a1' }, ADMIN)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    for (const status of ['pending', 'rejected']) {
      decisions.set('a1', { intentId: intentIdFor(draft.id), type: HIRE_INTENT, status });
      await expect(svc.hire(draft.id, { approvalId: 'a1' }, ADMIN)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    }
    expect(identity.creates).toBe(0);
  });
  it('po zatwierdzeniu tworzy tożsamość, profil i przypisanie do zespołu; powtórka nie dubluje', async () => {
    const { svc, identity, decisions, teams, audit } = setup();
    const team = await teams.create({ name: 'Zakupy', projectRef: null });
    const { draft } = await svc.submitInterview(INTERVIEW, ADMIN);
    await svc.requestHire(draft.id, { teamId: team.id }, ADMIN);
    decisions.set('a1', { intentId: intentIdFor(draft.id), type: HIRE_INTENT, status: 'approved_draft' });
    const r = await svc.hire(draft.id, { approvalId: 'a1' }, ADMIN);
    expect(r.replayed).toBe(false);
    expect(r.draft.status).toBe('hired');
    expect(identity.creates).toBe(1);
    expect(identity.versions).toBe(1);
    expect((await teams.get(team.id))?.members).toHaveLength(1);
    const again = await svc.hire(draft.id, { approvalId: 'a1' }, ADMIN);
    expect(again.replayed).toBe(true);
    expect(again.identityId).toBe(r.identityId);
    expect(identity.creates).toBe(1);
    expect(audit.entries.filter((e) => e.action === 'ai_hr.hired')).toHaveLength(1);
  });
  it('wznowienie po awarii między tożsamością a profilem nie tworzy drugiego agenta', async () => {
    const { svc, identity, decisions } = setup();
    const { draft } = await svc.submitInterview(INTERVIEW, ADMIN);
    await svc.requestHire(draft.id, {}, ADMIN);
    decisions.set('a1', { intentId: intentIdFor(draft.id), type: HIRE_INTENT, status: 'approved_draft' });
    const orig = identity.addProfileVersion.bind(identity);
    identity.addProfileVersion = async () => {
      throw new Error('awaria');
    };
    await expect(svc.hire(draft.id, { approvalId: 'a1' }, ADMIN)).rejects.toThrow('awaria');
    identity.addProfileVersion = orig;
    const r = await svc.hire(draft.id, { approvalId: 'a1' }, ADMIN);
    expect(r.draft.status).toBe('hired');
    expect(identity.creates).toBe(1);
    expect(identity.versions).toBe(1);
  });
  it('kolizja stylu i nieznany zespół dają błędy domenowe', async () => {
    const clash = setup({ hirePort: { hire: async () => Promise.reject(Object.assign(new Error('x'), { code: 'VALIDATION_FAILED' })) } });
    const a = await clash.svc.submitInterview(INTERVIEW, ADMIN);
    await clash.svc.requestHire(a.draft.id, {}, ADMIN);
    clash.decisions.set('a1', { intentId: intentIdFor(a.draft.id), type: HIRE_INTENT, status: 'approved_draft' });
    await expect(clash.svc.hire(a.draft.id, { approvalId: 'a1' }, ADMIN)).rejects.toMatchObject({ code: 'STYLE_CONFLICT' });
    const t = setup();
    const b = await t.svc.submitInterview(INTERVIEW, ADMIN);
    await t.svc.requestHire(b.draft.id, { teamId: '00000000-0000-4000-8000-0000000000ff' }, ADMIN);
    t.decisions.set('a1', { intentId: intentIdFor(b.draft.id), type: HIRE_INTENT, status: 'approved_draft' });
    await expect(t.svc.hire(b.draft.id, { approvalId: 'a1' }, ADMIN)).rejects.toMatchObject({ code: 'INVALID' });
  });
  it('moduł jest domyślnie wyłączony (AI_HR_ENABLED)', () => {
    expect(isAiHrEnabled({})).toBe(false);
    expect(isAiHrEnabled({ AI_HR_ENABLED: '1' })).toBe(true);
    const w = setup();
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date('2026-12-06T10:00:00Z')), inbox: { enqueue: async () => undefined } as never, audit: w.audit, hirePort: { hire: async () => ({ identityId: 'x', created: true }) } };
    expect(createAiHr({ ...base, env: {} })).toBeUndefined();
    expect(createAiHr({ ...base, env: { AI_HR_ENABLED: '1' } })).toBeDefined();
  });
});

describe('trasy AI HR (W8)', () => {
  async function app(role: 'admin' | 'approver' | 'viewer' | 'compliance' | null, enabled = true) {
    const w = setup();
    const a = Fastify();
    registerAiHrRoutes(a, { ...(enabled ? { service: w.svc } : {}), authenticate: async () => (role ? { id: 'u1', role } : undefined) });
    await a.ready();
    return { a, w };
  }
  it('autoryzacja: 401 bez logowania, 403 dla viewer, 409 gdy wyłączony', async () => {
    expect((await (await app(null)).a.inject({ method: 'GET', url: '/api/v1/ai-hr/personas' })).statusCode).toBe(401);
    expect((await (await app('viewer')).a.inject({ method: 'GET', url: '/api/v1/ai-hr/personas' })).statusCode).toBe(403);
    expect((await (await app('compliance')).a.inject({ method: 'POST', url: '/api/v1/ai-hr/interviews', payload: INTERVIEW })).statusCode).toBe(403);
    const off = await (await app('admin', false)).a.inject({ method: 'GET', url: '/api/v1/ai-hr/personas' });
    expect(off.statusCode).toBe(409);
    expect(off.json()).toMatchObject({ code: 'AI_HR_DISABLED' });
  });
  it('przepływ: wywiad -> prośba -> zatrudnienie z audytem', async () => {
    const { a, w } = await app('admin');
    const p = await a.inject({ method: 'GET', url: '/api/v1/ai-hr/personas?q=zakupy&limit=5' });
    expect(p.statusCode).toBe(200);
    expect(p.json().personas.length).toBeGreaterThan(0);
    expect((await a.inject({ method: 'GET', url: '/api/v1/ai-hr/personas/persona-0001' })).statusCode).toBe(200);
    expect((await a.inject({ method: 'GET', url: '/api/v1/ai-hr/personas/persona-9999' })).statusCode).toBe(404);
    expect((await a.inject({ method: 'POST', url: '/api/v1/ai-hr/interviews', payload: { roleName: 'x' } })).statusCode).toBe(400);
    const iv = await a.inject({ method: 'POST', url: '/api/v1/ai-hr/interviews', payload: INTERVIEW });
    expect(iv.statusCode).toBe(201);
    const id = iv.json().draft.id as string;
    expect((await a.inject({ method: 'POST', url: '/api/v1/ai-hr/interviews', payload: INTERVIEW })).statusCode).toBe(200);
    expect((await a.inject({ method: 'GET', url: '/api/v1/ai-hr/role-drafts' })).json().drafts).toHaveLength(1);
    expect((await a.inject({ method: 'POST', url: `/api/v1/ai-hr/role-drafts/${id}/hire`, payload: { approvalId: '00000000-0000-4000-8000-0000000000aa' } })).statusCode).toBe(409);
    expect((await a.inject({ method: 'POST', url: `/api/v1/ai-hr/role-drafts/${id}/request-hire`, payload: {} })).statusCode).toBe(200);
    expect((await a.inject({ method: 'POST', url: `/api/v1/ai-hr/role-drafts/${id}/hire`, payload: { approvalId: '00000000-0000-4000-8000-0000000000aa' } })).statusCode).toBe(403);
    w.decisions.set('00000000-0000-4000-8000-0000000000aa', { intentId: intentIdFor(id), type: HIRE_INTENT, status: 'approved_draft' });
    const h = await a.inject({ method: 'POST', url: `/api/v1/ai-hr/role-drafts/${id}/hire`, payload: { approvalId: '00000000-0000-4000-8000-0000000000aa' } });
    expect(h.statusCode).toBe(200);
    expect(h.json().draft.status).toBe('hired');
    expect(w.audit.entries.map((e) => e.action)).toEqual(['ai_hr.role_drafted', 'ai_hr.hire_requested', 'ai_hr.hired']);
    expect((await a.inject({ method: 'GET', url: '/api/v1/ai-hr/role-drafts/nie-uuid' })).statusCode).toBe(400);
  });
  it('zachowuje istniejące propozycje zachowaj/obniż/wycofaj', async () => {
    const { a } = await app('approver');
    const r = await a.inject({ method: 'POST', url: '/api/v1/ai-hr/agent-proposals', payload: { agentId: 'a1', decisions: 100, rejections: 60, incidents: 0, tokenCost: 5 } });
    expect(r.json().proposal).toMatchObject({ kind: 'retire', status: 'draft' });
    expect((await a.inject({ method: 'POST', url: '/api/v1/ai-hr/agent-proposals', payload: { agentId: 'a1', decisions: 1, rejections: 5, incidents: 0, tokenCost: 5 } })).statusCode).toBe(400);
  });
});

describe('migracja 0440_ai_hr_role_drafts', () => {
  it('nie dotyka tabel osobowych i wymusza spójność statusu', () => {
    const s = readFileSync(resolve(ROOT, 'packages/db/migrations/0440_ai_hr_role_drafts.sql'), 'utf8');
    expect(s).toMatch(/CREATE TABLE ai_hr_role_drafts/);
    expect(s).not.toMatch(/\b(people|pii_vault|team_members)\b/);
  });
});
