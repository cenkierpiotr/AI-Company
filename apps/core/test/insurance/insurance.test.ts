import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import type { MgmtActor } from '../../src/mgmt-kit/index.js';
import { InsuranceService } from '../../src/insurance/service.js';
import { InMemoryInsuranceStore } from '../../src/insurance/store.js';
import { registerInsuranceRoutes } from '../../src/insurance/routes.js';
import { isInsuranceEnabled, wireInsurance } from '../../src/insurance/wire.js';
import { FakeInsurerGateway, INSURANCE_CLAIM_INTENT, INSURANCE_RENEWAL_INTENT } from '../../src/insurance/types.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN: MgmtActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: MgmtActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000515001' };
const OWNER = '33333333-3333-4333-8333-333333333333';
const GHOST = '00000000-0000-4000-8000-00000000ffff';

function setup() {
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const store = new InMemoryInsuranceStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const gateway = new FakeInsurerGateway();
  let n = 0;
  const svc = new InsuranceService({ clock, store, inbox, audit, gateway, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, svc, gateway };
}
const pol = { number: 'LUM/OC/2026/01', kind: 'liability', insurer: 'Towarzystwo Ubezpieczen Przyklad', startOn: '2026-01-01', endOn: '2026-12-31', ownerRef: OWNER };
const claim = (policyId: string) => ({ policyId, occurredOn: '2026-11-20', category: 'damage' });

describe('Ubezpieczenia: polisy', () => {
  it('rejestracja idempotentna po numerze; walidacja; anulowanie tylko czlowiek', async () => {
    const s = setup();
    const a = await s.svc.registerPolicy(pol, AGENT);
    expect((await s.svc.registerPolicy(pol, AGENT)).policy.id).toBe(a.policy.id);
    expect(s.store.policies.rows.size).toBe(1);
    await expect(s.svc.registerPolicy({ ...pol, number: 'x' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.registerPolicy({ ...pol, number: 'LUM/2', endOn: '2025-12-31' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.registerPolicy({ ...pol, number: 'LUM/3', kind: 'zycie' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.cancelPolicy(a.policy.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.cancelPolicy(a.policy.id, HUMAN)).status).toBe('cancelled');
    await expect(s.svc.cancelPolicy(a.policy.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.draftClaim(claim(a.policy.id), AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('wygasajace: tylko aktywne w oknie, od najblizszej', async () => {
    const s = setup();
    await s.svc.registerPolicy(pol, AGENT);
    await s.svc.registerPolicy({ ...pol, number: 'LUM/CYB/01', kind: 'cyber', endOn: '2027-01-15' }, AGENT);
    await s.svc.registerPolicy({ ...pol, number: 'LUM/FLT/01', kind: 'fleet', endOn: '2027-06-30' }, AGENT);
    const r = await s.svc.expiringPolicies(60);
    expect(r.map((x) => [x.policy.number, x.daysLeft])).toEqual([['LUM/OC/2026/01', 25], ['LUM/CYB/01', 40]]);
  });
});

describe('Ubezpieczenia: szkody (draft)', () => {
  it('szkic idempotentny, okres polisy, brak przyszlosci; propozycja tylko inbox; wyslanie tylko czlowiek przez port fake', async () => {
    const s = setup();
    const { policy } = await s.svc.registerPolicy(pol, AGENT);
    const a = await s.svc.draftClaim(claim(policy.id), AGENT);
    expect((await s.svc.draftClaim(claim(policy.id), AGENT)).claim.id).toBe(a.claim.id);
    await expect(s.svc.draftClaim({ ...claim(policy.id), occurredOn: '2025-05-01' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.draftClaim({ ...claim(policy.id), occurredOn: '2026-12-20' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.draftClaim({ ...claim(policy.id), category: 'fire' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.draftClaim(claim(GHOST), AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(s.svc.decideClaim(a.claim.id, true, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    const { intentId } = await s.svc.proposeClaim(a.claim.id, AGENT);
    expect(s.inbox.items.some((i) => i.intentId === intentId && i.type === INSURANCE_CLAIM_INTENT)).toBe(true);
    expect(s.gateway.sent).toHaveLength(0);
    await expect(s.svc.proposeClaim(a.claim.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.decideClaim(a.claim.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const done = await s.svc.decideClaim(a.claim.id, true, HUMAN);
    expect(done.claim.status).toBe('submitted');
    expect(done.claim.submittedBy).toBe(HUMAN.id);
    expect(s.gateway.sent).toEqual([{ claimId: a.claim.id, policyNumber: pol.number }]);
  });

  it('odrzucenie wraca do szkicu bez wysylki; rozstrzygniecie tylko czlowiek i tylko po wyslaniu', async () => {
    const s = setup();
    const { policy } = await s.svc.registerPolicy(pol, AGENT);
    const { claim: c } = await s.svc.draftClaim(claim(policy.id), AGENT);
    await s.svc.proposeClaim(c.id, AGENT);
    expect((await s.svc.decideClaim(c.id, false, HUMAN)).claim.status).toBe('draft');
    expect(s.gateway.sent).toHaveLength(0);
    await expect(s.svc.resolveClaim(c.id, 'settled', HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.proposeClaim(c.id, AGENT);
    await s.svc.decideClaim(c.id, true, HUMAN);
    await expect(s.svc.resolveClaim(c.id, 'settled', AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.resolveClaim(c.id, 'paid', HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    const r = await s.svc.resolveClaim(c.id, 'settled', HUMAN);
    expect([r.status, r.resolvedBy, r.resolvedOn]).toEqual(['settled', HUMAN.id, '2026-12-06']);
    await expect(s.svc.resolveClaim(c.id, 'rejected', HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('Ubezpieczenia: odnowienia', () => {
  it('plan idempotentny, propozycja tylko inbox, decyzja tylko czlowiek', async () => {
    const s = setup();
    const { policy } = await s.svc.registerPolicy(pol, AGENT);
    const a = await s.svc.planRenewal(policy.id, AGENT);
    expect(a.renewal.renewalOn).toBe('2026-12-31');
    expect((await s.svc.planRenewal(policy.id, AGENT)).created).toBe(false);
    await expect(s.svc.decideRenewal(a.renewal.id, 'renew', HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    const { intentId } = await s.svc.proposeRenewal(a.renewal.id, AGENT);
    expect(s.inbox.items.some((i) => i.intentId === intentId && i.type === INSURANCE_RENEWAL_INTENT)).toBe(true);
    await expect(s.svc.decideRenewal(a.renewal.id, 'renew', AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.decideRenewal(a.renewal.id, 'maybe', HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    const d = await s.svc.decideRenewal(a.renewal.id, 'not_renew', HUMAN);
    expect([d.status, d.decision, d.decidedBy]).toEqual(['decided', 'not_renew', HUMAN.id]);
    await expect(s.svc.decideRenewal(a.renewal.id, 'renew', HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('Ubezpieczenia: trasy, wire, definicje', () => {
  const mk = (role: 'admin' | 'viewer' | 'compliance' | null, enabled = true) => {
    const s = setup();
    const app = Fastify();
    registerInsuranceRoutes(app, { ...(enabled ? { service: s.svc } : {}), authenticate: async () => (role ? { id: HUMAN.id, role } : undefined) });
    return app;
  };
  it('401, 403, 409 gdy wylaczony, 400, 404, 200', { timeout: 60000 }, async () => {
    const post = (a: ReturnType<typeof mk>, url: string, payload: unknown) => a.inject({ method: 'POST', url, payload: payload as object });
    expect((await post(mk(null), '/api/v1/insurance/policies', pol)).statusCode).toBe(401);
    expect((await post(mk('viewer'), '/api/v1/insurance/policies', pol)).statusCode).toBe(403);
    const off = await post(mk('admin', false), '/api/v1/insurance/policies', pol);
    expect(off.statusCode).toBe(409);
    expect(off.json().code).toBe('INSURANCE_DISABLED');
    const admin = mk('admin');
    expect((await post(admin, '/api/v1/insurance/policies', pol)).statusCode).toBe(200);
    expect((await post(admin, '/api/v1/insurance/policies', { ...pol, number: 'x' })).statusCode).toBe(400);
    expect((await post(admin, '/api/v1/insurance/claims/propose', { claimId: GHOST })).statusCode).toBe(404);
    expect((await mk('compliance').inject({ method: 'GET', url: '/api/v1/insurance/policies/expiring?days=30' })).statusCode).toBe(200);
  });

  it('wire: domyslnie wylaczony, wlaczany INSURANCE_ENABLED=1', () => {
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date('2026-12-06T10:00:00Z')), inbox: new FakeInboxSink(), audit: new FakeAuditSink() };
    expect(isInsuranceEnabled({})).toBe(false);
    expect(wireInsurance({ ...base, env: {} })).toBeUndefined();
    expect(wireInsurance({ ...base, env: { INSURANCE_ENABLED: '1' } })?.service).toBeInstanceOf(InsuranceService);
  });

  it('procesy maja po jednym kroku approval na wlasciwy intent; agent tylko z allowlisty narzedzi', () => {
    for (const [f, intent] of [['insurance-claim', INSURANCE_CLAIM_INTENT], ['insurance-renewal', INSURANCE_RENEWAL_INTENT]] as const) {
      const proc = parse(readFileSync(resolve(ROOT, `processes/${f}.yaml`), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
      expect(proc.steps.filter((x) => x.kind === 'approval').map((x) => x.intent_type)).toEqual([intent]);
    }
    const a = parse(readFileSync(resolve(ROOT, 'agents/insurance/insurance-coordinator.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
    for (const t of a.tools) expect(['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric']).toContain(t);
  });
});
