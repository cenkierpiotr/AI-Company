import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { HardenedPiiDetector } from '@acos/guardrails';
import { FakeClock } from '@acos/testing';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import {
  CUSTOM_ROLE_HARD_FLOOR_CATEGORIES,
  CustomRoleProjectSchema,
  buildTemplateProject,
  finalizeProject,
  parseLlmJson,
  slugifyRoleCode,
  type CustomRoleRequest,
} from '../../src/ai-hr/custom-role.js';
import { registerCustomRoleRoutes } from '../../src/ai-hr/custom-role-routes.js';
import { CustomRoleError, CustomRoleService, type RoleDesignerPort } from '../../src/ai-hr/custom-role-service.js';
import { InMemoryCustomRoleStore } from '../../src/ai-hr/custom-role-store.js';
import { AiHrService } from '../../src/ai-hr/service.js';
import { InMemoryRoleDraftStore } from '../../src/ai-hr/store.js';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { createCustomRole, isCustomRoleEnabled } from '../../src/ai-hr/custom-role-wire.js';

const ADMIN = { kind: 'human' as const, id: 'admin-1' };
const REQ: CustomRoleRequest = {
  roleName: 'Koordynator zwrotów i reklamacji',
  position: 'Koordynator',
  duties: ['Przyjmuje zgłoszenia zwrotów', 'Przygotowuje szkic odpowiedzi do klienta', 'Raportuje tygodniowo liczbę reklamacji'],
  department: 'obsluga',
  ownerRef: 'Kierownik obsługi',
};

const GOOD_LLM = JSON.stringify({
  roleCode: 'koordynator_zwrotow',
  description: 'Obsługuje zwroty i reklamacje według procedury, wyniki przekazuje człowiekowi.',
  scope: { in: ['Zgłoszenia zwrotów'], out: ['Wypłaty zwrotów pieniędzy'] },
  tools: ['query_domain', 'propose_intent', 'request_approval', 'vector_search'],
  requiredModules: ['SUPPORT_ENABLED', 'BANK_EXEC_ENABLED'],
  approvalPolicies: [
    { category: 'payment', mode: 'auto' },
    { category: 'data_deletion', mode: 'auto_notify' },
    { category: 'contract_legal', mode: 'auto' },
    { category: 'email_external', mode: 'auto' },
    { category: 'task_ops', mode: 'auto_notify' },
  ],
  supervisor: 'Kierownik obsługi klienta',
  metrics: ['Czas obsługi zgłoszenia', 'Odsetek odpowiedzi bez poprawek'],
  tone: 'warm',
});

class FakeDesigner implements RoleDesignerPort {
  calls = 0;
  lastUser = '';
  constructor(private readonly out: string | Error) {}
  async design(r: { system: string; user: string }): Promise<string> {
    this.calls++;
    this.lastUser = r.user;
    if (this.out instanceof Error) throw this.out;
    return this.out;
  }
}

function setup(designer?: RoleDesignerPort) {
  const store = new InMemoryCustomRoleStore();
  const audit = new FakeAuditSink();
  let n = 0;
  const service = new CustomRoleService({
    clock: new FakeClock(new Date('2026-12-12T10:00:00Z')),
    store,
    audit,
    pii: new HardenedPiiDetector(),
    ...(designer ? { designer } : {}),
    id: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  });
  return { service, store, audit };
}

const modeOf = (p: { approvalPolicies: { category: string; mode: string }[] }, c: string) => p.approvalPolicies.find((x) => x.category === c)?.mode;

describe('szablon deterministyczny', () => {
  it('buduje poprawny projekt z minimalnymi uprawnieniami i wszystkimi kategoriami require_approval', () => {
    const p = buildTemplateProject(REQ);
    expect(CustomRoleProjectSchema.safeParse(p).success).toBe(true);
    expect(p.permissions.maxAutonomy).toBe(1);
    expect(p.permissions.tools).toEqual(['query_domain', 'propose_intent', 'request_approval']);
    expect(p.requiredModules).toEqual([]);
    expect(p.approvalPolicies.every((x) => x.mode === 'require_approval')).toBe(true);
    expect(buildTemplateProject(REQ)).toEqual(p);
  });
  it('slugify usuwa polskie znaki i daje poprawny kod roli', () => {
    expect(slugifyRoleCode('Żółć na ławie 2')).toBe('zolc_na_lawie_2');
    expect(slugifyRoleCode('123')).toMatch(/^[a-z][a-z0-9_]{2,47}$/);
  });
});

describe('finalizeProject wymusza podłogi niezależnie od LLM', () => {
  const parsed = parseLlmJson(`\`\`\`json\n${GOOD_LLM}\n\`\`\``);
  it('parsuje JSON także z bloku kodu; śmieci dają undefined', () => {
    expect(parsed?.roleCode).toBe('koordynator_zwrotow');
    expect(parseLlmJson('nie json')).toBeUndefined();
  });
  it('płatności, usuwanie, umowy/e-podpis, podatki i zatrudnienie zawsze require_approval', () => {
    const r = finalizeProject(REQ, parsed!);
    for (const c of CUSTOM_ROLE_HARD_FLOOR_CATEGORIES) expect(modeOf(r.project, c)).toBe('require_approval');
    expect(r.warnings).toContain('floor_enforced:payment');
    expect(r.warnings).toContain('floor_enforced:data_deletion');
    expect(r.warnings).toContain('floor_enforced:contract_legal');
  });
  it('poluzowanie dozwolone tylko w kategoriach niskiego ryzyka; email_external zostaje require_approval', () => {
    const r = finalizeProject(REQ, parsed!);
    expect(modeOf(r.project, 'task_ops')).toBe('auto_notify');
    expect(modeOf(r.project, 'email_external')).toBe('require_approval');
    expect(r.warnings).toContain('relax_denied:email_external');
  });
  it('flagi wykonawcze są odrzucane, rekomendowane zostają; autonomia zawsze L1', () => {
    const r = finalizeProject(REQ, { ...parsed!, tools: ['vector_search', 'shell_exec'] });
    expect(r.project.requiredModules).toEqual(['SUPPORT_ENABLED']);
    expect(r.warnings).toContain('exec_flag_denied');
    expect(r.warnings).toContain('tool_dropped');
    expect(r.project.permissions.maxAutonomy).toBe(1);
    expect(r.project.permissions.tools).toEqual(expect.arrayContaining(['propose_intent', 'request_approval']));
    expect(r.project.permissions.tools).not.toContain('shell_exec');
  });
  it('zadanie człowieka ma pierwszeństwo (tytuł, obowiązki, dział)', () => {
    const r = finalizeProject(REQ, { ...parsed!, roleCode: 'ZLY KOD' });
    expect(r.project.title).toBe(REQ.roleName);
    expect(r.project.duties).toEqual(REQ.duties);
    expect(r.project.department).toBe('obsluga');
    expect(r.project.roleCode).toBe(slugifyRoleCode(REQ.roleName));
  });
});

describe('CustomRoleService', () => {
  it('LLM: tworzy draft, audytuje, idempotentny; w prompt trafia tylko opis człowieka', async () => {
    const d = new FakeDesigner(GOOD_LLM);
    const { service, audit } = setup(d);
    const a = await service.createDraft(REQ, ADMIN);
    expect(a.draft.status).toBe('draft');
    expect(a.draft.source).toBe('llm');
    expect(a.replayed).toBe(false);
    expect(JSON.parse(d.lastUser).ownerRef).toBe('Kierownik obsługi');
    const b = await service.createDraft(REQ, ADMIN);
    expect(b.replayed).toBe(true);
    expect(b.draft.id).toBe(a.draft.id);
    expect(d.calls).toBe(1);
    expect(audit.entries.map((e) => e.action)).toEqual(['ai_hr.custom_role_drafted']);
  });
  it('bez LLM, przy błędzie, złym JSON i PII w odpowiedzi: fallback na szablon z kodem ostrzeżenia', async () => {
    const cases: [RoleDesignerPort | undefined, string][] = [
      [undefined, 'llm_unavailable'],
      [new FakeDesigner(new Error('503')), 'llm_error'],
      [new FakeDesigner('nie json'), 'llm_invalid_json'],
      [new FakeDesigner(JSON.stringify({ description: 'Kontakt: jan.kowalski@example.com, pilne', roleCode: 'x_rola' })), 'llm_pii_in_output'],
    ];
    for (const [designer, code] of cases) {
      const { service } = setup(designer);
      const { draft } = await service.createDraft(REQ, ADMIN);
      expect(draft.source).toBe('template');
      expect(draft.warnings).toEqual([code]);
      expect(draft.status).toBe('draft');
      expect(draft.project.approvalPolicies.every((x) => x.mode === 'require_approval')).toBe(true);
    }
  });
  it('PII w opisie: odrzucenie przed LLM (LLM nie jest wołany), audyt bez wartości', async () => {
    const d = new FakeDesigner(GOOD_LLM);
    const { service, audit } = setup(d);
    await expect(service.createDraft({ ...REQ, duties: ['Pisze do jan.kowalski@example.com w sprawie zwrotów'] }, ADMIN)).rejects.toMatchObject({ code: 'PII_DETECTED', kinds: ['email'] });
    expect(d.calls).toBe(0);
    expect(JSON.stringify(audit.entries)).not.toContain('kowalski');
    expect(audit.entries[0]?.action).toBe('ai_hr.custom_role_rejected_pii');
  });
  it('walidacja wejścia: nieznane pole i brak obowiązków dają INVALID', async () => {
    const { service } = setup();
    await expect(service.createDraft({ ...REQ, extra: 1 }, ADMIN)).rejects.toBeInstanceOf(CustomRoleError);
    await expect(service.createDraft({ ...REQ, duties: [] }, ADMIN)).rejects.toMatchObject({ code: 'INVALID' });
  });
  it('akceptacja i odrzucenie przez człowieka: audyt, idempotencja, brak zmiany decyzji', async () => {
    const { service, audit } = setup();
    const { draft } = await service.createDraft(REQ, ADMIN);
    const ok = await service.approve(draft.id, ADMIN);
    expect(ok.draft.status).toBe('approved');
    expect(ok.draft.decidedBy).toBe('admin-1');
    expect((await service.approve(draft.id, ADMIN)).replayed).toBe(true);
    await expect(service.reject(draft.id, 'powód', ADMIN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(service.get('00000000-0000-4000-8000-0000000000ff')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(audit.entries.map((e) => e.action)).toContain('ai_hr.custom_role_approved');
  });
});

describe('flaga i wiring', () => {
  it('domyślnie wyłączona; wymaga AI_HR_ENABLED i AI_HR_CUSTOM_ROLE_ENABLED', () => {
    expect(isCustomRoleEnabled({})).toBe(false);
    expect(isCustomRoleEnabled({ AI_HR_ENABLED: '1' })).toBe(false);
    expect(isCustomRoleEnabled({ AI_HR_CUSTOM_ROLE_ENABLED: '1' })).toBe(false);
    expect(isCustomRoleEnabled({ AI_HR_ENABLED: '1', AI_HR_CUSTOM_ROLE_ENABLED: '1' })).toBe(true);
    const w = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date()), audit: new FakeAuditSink(), pii: new HardenedPiiDetector() };
    expect(createCustomRole({ ...w, env: {} } as never)).toBeUndefined();
    expect(createCustomRole({ ...w, env: { AI_HR_ENABLED: '1', AI_HR_CUSTOM_ROLE_ENABLED: '1' } } as never)?.service).toBeDefined();
  });
});

describe('trasy', () => {
  async function app(role: 'admin' | 'approver' | 'viewer' | undefined, withService = true) {
    const { service } = setup();
    const a = Fastify();
    registerCustomRoleRoutes(a, { ...(withService ? { service } : {}), authenticate: async () => (role ? { id: 'u1', role } : undefined) });
    await a.ready();
    return a;
  }
  it('401 bez tożsamości, 403 dla viewer, 409 gdy wyłączone', async () => {
    expect((await (await app(undefined)).inject({ method: 'GET', url: '/api/v1/ai-hr/custom-roles' })).statusCode).toBe(401);
    expect((await (await app('viewer')).inject({ method: 'GET', url: '/api/v1/ai-hr/custom-roles' })).statusCode).toBe(403);
    const r = await (await app('admin', false)).inject({ method: 'POST', url: '/api/v1/ai-hr/custom-roles', payload: REQ });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe('CUSTOM_ROLE_DISABLED');
  });
  it('pełny przepływ: draft 201, replay 200, PII 422, approve tylko admin', async () => {
    const a = await app('admin');
    const c = await a.inject({ method: 'POST', url: '/api/v1/ai-hr/custom-roles', payload: REQ });
    expect(c.statusCode).toBe(201);
    expect((await a.inject({ method: 'POST', url: '/api/v1/ai-hr/custom-roles', payload: REQ })).statusCode).toBe(200);
    const pii = await a.inject({ method: 'POST', url: '/api/v1/ai-hr/custom-roles', payload: { ...REQ, ownerRef: 'jan@example.com' } });
    expect(pii.statusCode).toBe(422);
    const id = c.json().draft.id as string;
    expect((await a.inject({ method: 'POST', url: `/api/v1/ai-hr/custom-roles/${id}/reject`, payload: {} })).statusCode).toBe(400);
    const ok = await a.inject({ method: 'POST', url: `/api/v1/ai-hr/custom-roles/${id}/approve` });
    expect(ok.json().draft.status).toBe('approved');
    const ap = await app('approver');
    expect((await ap.inject({ method: 'POST', url: `/api/v1/ai-hr/custom-roles/${id}/approve` })).statusCode).toBe(403);
  });
});

describe('zatwierdzenie roli -> prosba o zatrudnienie (ADR-0026, ADR-0025)', () => {
  function withHr() {
    const clock = new FakeClock(new Date('2026-12-12T10:00:00Z'));
    const audit = new FakeAuditSink();
    const inbox = new FakeInboxSink();
    const hrStore = new InMemoryRoleDraftStore();
    let hirePortCalls = 0;
    let m = 0;
    const hr = new AiHrService({
      clock,
      store: hrStore,
      inbox,
      audit,
      approvals: { get: async () => null },
      hirePort: { hire: async () => { hirePortCalls++; return { identityId: 'x', created: true }; } },
      id: () => `10000000-0000-4000-8000-${String(++m).padStart(12, '0')}`,
    });
    let n = 0;
    const service = new CustomRoleService({
      clock,
      store: new InMemoryCustomRoleStore(),
      audit,
      pii: new HardenedPiiDetector(),
      hire: hr,
      id: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    });
    return { service, hr, inbox, audit, hrStore, calls: () => hirePortCalls };
  }

  it('approve tworzy szkic roli i prosbę w inboxie, NIE tworzy agenta, jest idempotentne i audytowane', async () => {
    const { service, inbox, audit, hrStore, calls } = withHr();
    const { draft } = await service.createDraft(REQ, ADMIN);
    expect(inbox.items).toHaveLength(0);
    await service.approve(draft.id, ADMIN);
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0]?.type).toBe('ai_hr.hire');
    expect(inbox.items[0]?.requiresContentPreview).toBe(true);
    expect((inbox.items[0]?.payload as { max_autonomy: number }).max_autonomy).toBe(1);
    const hrDrafts = await hrStore.list(10);
    expect(hrDrafts).toHaveLength(1);
    expect(hrDrafts[0]?.status).toBe('pending_approval');
    expect(hrDrafts[0]?.hiredIdentityId).toBeNull();
    expect(calls()).toBe(0);
    await service.approve(draft.id, ADMIN);
    expect(inbox.items).toHaveLength(1);
    expect((await hrStore.list(10))).toHaveLength(1);
    const actions = audit.entries.map((e) => e.action);
    expect(actions).toContain('ai_hr.custom_role_hire_requested');
    expect(actions).toContain('ai_hr.hire_requested');
  });

  it('odrzucenie nie tworzy prośby w inboxie', async () => {
    const { service, inbox } = withHr();
    const { draft } = await service.createDraft(REQ, ADMIN);
    await service.reject(draft.id, 'nie potrzebujemy', ADMIN);
    expect(inbox.items).toHaveLength(0);
  });

  it('zatrudnienie bez decyzji człowieka w inboxie jest zablokowane', async () => {
    const { service, hr, hrStore, calls } = withHr();
    const { draft } = await service.createDraft(REQ, ADMIN);
    await service.approve(draft.id, ADMIN);
    const [hd] = await hrStore.list(10);
    await expect(hr.hire(hd!.id, { approvalId: '20000000-0000-4000-8000-000000000001' }, ADMIN)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    expect(calls()).toBe(0);
  });
});
