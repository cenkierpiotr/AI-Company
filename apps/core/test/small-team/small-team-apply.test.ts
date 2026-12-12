import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { AiHrService } from '../../src/ai-hr/service.js';
import { InMemoryRoleDraftStore } from '../../src/ai-hr/store.js';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { ApprovalPolicyAdmin } from '../../src/policy/approval-policy-admin.js';
import { InMemoryApprovalPolicyStore } from '../../src/policy/approval-policy-store.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { OFFICE_ROLE_CODES } from '../../src/small-team/catalog.js';
import { loadOfficePersonas } from '../../src/small-team/office-personas.js';
import { registerSmallTeamRoutes } from '../../src/small-team/routes.js';
import { SmallTeamService } from '../../src/small-team/service.js';
import { InMemorySmallTeamStore } from '../../src/small-team/store.js';

const ADMIN = { id: 'admin-1', role: 'admin' as const };

function setup() {
  const clock = new FakeClock(new Date('2026-12-12T10:00:00Z'));
  const audit = new FakeAuditSink();
  const inbox = new FakeInboxSink();
  const hrStore = new InMemoryRoleDraftStore();
  let h = 0;
  const hr = new AiHrService({ clock, store: hrStore, inbox, audit, approvals: { get: async () => null }, hirePort: { hire: async () => ({ identityId: 'x', created: true }) }, id: () => `10000000-0000-4000-8000-${String(++h).padStart(12, '0')}` });
  const policyStore = new InMemoryApprovalPolicyStore();
  const policies = new ApprovalPolicyAdmin(policyStore, audit);
  let n = 0;
  const service = new SmallTeamService({ clock, store: new InMemorySmallTeamStore(), policies, hr, audit, personas: loadOfficePersonas(), id: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { service, hrStore, inbox, audit, policyStore };
}

describe('small-team: zastosowanie presetu (ADR-0027, ADR-0025)', () => {
  it('ustawia polityki, tworzy 4 szkice zatrudnienia, nie wysyla prosb ani nie wlacza flag', async () => {
    const { service, hrStore, inbox, audit, policyStore } = setup();
    const r = await service.apply({ reason: 'start małej firmy' }, ADMIN);
    expect(r.replayed).toBe(false);
    expect(r.flagsEnabled).toEqual([]);
    expect(r.application.roleCodes).toEqual([...OFFICE_ROLE_CODES]);
    const drafts = await hrStore.list(20);
    expect(drafts).toHaveLength(4);
    expect(drafts.every((d) => d.status === 'draft' && d.hiredIdentityId === null && d.content.manifest.max_autonomy === 1)).toBe(true);
    expect(inbox.items).toHaveLength(0);
    const pol = await policyStore.listPolicies();
    for (const c of ['payment', 'data_deletion', 'hr_hiring', 'contract_legal', 'tax_filing', 'email_external']) {
      expect(pol.find((p) => p.category === c)?.mode).toBe('require_approval');
    }
    const actions = audit.entries.map((e) => e.action);
    expect(actions).toContain('small_team.preset_applied');
    expect(actions).toContain('approval_policy.preset_applied');
  });

  it('jest idempotentne i obsługuje obsadę z kreatora', async () => {
    const { service, hrStore } = setup();
    const a = await service.apply({ answers: { invoices: true, documents: true }, reason: 'kreator' }, ADMIN);
    expect(a.roles.map((x) => x.code)).toEqual(['document_clerk', 'invoice_clerk']);
    expect(a.application.answers).toEqual({ invoices: true, documents: true });
    const b = await service.apply({ answers: { documents: true, invoices: true }, reason: 'kreator' }, ADMIN);
    expect(b.replayed).toBe(true);
    expect(b.application.id).toBe(a.application.id);
    expect(await hrStore.list(20)).toHaveLength(2);
  });

  it('pusty kreator = EMPTY, nieznane pytanie = błąd', async () => {
    const { service } = setup();
    await expect(service.apply({ answers: {}, reason: 'x y z' }, ADMIN)).rejects.toMatchObject({ code: 'EMPTY' });
    await expect(service.apply({ answers: { zly: true }, reason: 'x y z' }, ADMIN)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('small-team: POST /apply', () => {
  const build = (role: 'admin' | 'approver' | 'viewer', withService = true) => {
    const app = Fastify();
    const { service } = setup();
    registerSmallTeamRoutes(app, { enabled: true, ...(withService ? { service } : {}), authenticate: async () => ({ id: 'u1', role }) });
    return app;
  };
  it('tylko admin; 409 bez AI HR; 201 potem 200 (replay); 400 dla złego ciała', async () => {
    expect((await build('approver').inject({ method: 'POST', url: '/api/v1/small-team/apply', payload: {} })).statusCode).toBe(403);
    expect((await build('admin', false).inject({ method: 'POST', url: '/api/v1/small-team/apply', payload: {} })).statusCode).toBe(409);
    const app = build('admin');
    expect((await app.inject({ method: 'POST', url: '/api/v1/small-team/apply', payload: { zle: 1 } })).statusCode).toBe(400);
    const a = await app.inject({ method: 'POST', url: '/api/v1/small-team/apply', payload: {} });
    expect(a.statusCode).toBe(201);
    expect(a.json().flags_enabled).toEqual([]);
    expect((await app.inject({ method: 'POST', url: '/api/v1/small-team/apply', payload: {} })).statusCode).toBe(200);
    expect((await build('admin').inject({ method: 'POST', url: '/api/v1/small-team/apply', payload: { answers: {} } })).statusCode).toBe(422);
  });
});
