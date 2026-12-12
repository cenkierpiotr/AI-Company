import type { FastifyInstance } from 'fastify';
import { bodyField as f, routeKit, type RouteDeps } from '../mgmt-kit/index.js';
import type { InsuranceService } from './service.js';

export type InsuranceRouteDeps = RouteDeps<InsuranceService>;

const s = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Trasy ubezpieczen (/api/v1/insurance/*): zapis tylko admin/approver; wyslanie szkody, rozstrzygniecie i decyzje zawsze jako czlowiek. */
export function registerInsuranceRoutes(app: FastifyInstance, deps: InsuranceRouteDeps): void {
  const r = routeKit<InsuranceService>(app, '/api/v1/insurance', 'INSURANCE_DISABLED', deps);
  r.post('policies', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.registerPolicy({ number: s(f(body, 'number')), kind: s(f(body, 'kind')), insurer: s(f(body, 'insurer')), startOn: s(f(body, 'startOn')), endOn: s(f(body, 'endOn')), ownerRef: s(f(body, 'ownerRef')) }, actor)) }));
  r.post('policies/cancel', async ({ body, svc, actor }) => ({ ok: true, policy: await svc.cancelPolicy(s(f(body, 'policyId')), actor) }));
  r.post('claims', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.draftClaim({ policyId: s(f(body, 'policyId')), occurredOn: s(f(body, 'occurredOn')), category: s(f(body, 'category')) }, actor)) }));
  r.post('claims/propose', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.proposeClaim(s(f(body, 'claimId')), actor)) }));
  r.post('claims/decide', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.decideClaim(s(f(body, 'claimId')), f(body, 'approve') === true, actor)) }));
  r.post('claims/resolve', async ({ body, svc, actor }) => ({ ok: true, claim: await svc.resolveClaim(s(f(body, 'claimId')), s(f(body, 'outcome')), actor) }));
  r.post('renewals', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.planRenewal(s(f(body, 'policyId')), actor)) }));
  r.post('renewals/propose', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.proposeRenewal(s(f(body, 'renewalId')), actor)) }));
  r.post('renewals/decide', async ({ body, svc, actor }) => ({ ok: true, renewal: await svc.decideRenewal(s(f(body, 'renewalId')), s(f(body, 'decision')), actor) }));
  r.get('policies/expiring', async ({ svc, query }) => ({ ok: true, items: await svc.expiringPolicies(Number(query['days'] ?? 60) || 60) }));
}
