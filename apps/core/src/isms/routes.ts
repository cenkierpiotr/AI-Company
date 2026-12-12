import type { FastifyInstance } from 'fastify';
import { bodyField as f, routeKit, type RouteDeps } from '../mgmt-kit/index.js';
import type { IsmsService } from './service.js';

export type IsmsRouteDeps = RouteDeps<IsmsService>;

const s = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Trasy ISMS (/api/v1/isms/*): zapis tylko admin/approver; decyzje (SoA, wynik testu) zawsze jako czlowiek. */
export function registerIsmsRoutes(app: FastifyInstance, deps: IsmsRouteDeps): void {
  const r = routeKit<IsmsService>(app, '/api/v1/isms', 'ISMS_DISABLED', deps);
  r.post('assets', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.registerAsset({ kind: s(f(body, 'kind')), title: s(f(body, 'title')), ownerRef: s(f(body, 'ownerRef')), classification: s(f(body, 'classification')) }, actor)) }));
  r.post('assets/classify', async ({ body, svc, actor }) => ({ ok: true, asset: await svc.classifyAsset(s(f(body, 'assetId')), s(f(body, 'classification')), actor) }));
  r.post('assets/retire', async ({ body, svc, actor }) => ({ ok: true, asset: await svc.retireAsset(s(f(body, 'assetId')), actor) }));
  r.post('soa', async ({ svc, actor }) => ({ ok: true, ...(await svc.createDeclaration(actor)) }));
  r.post('soa/entries', async ({ body, svc, actor }) => ({
    ok: true,
    ...(await svc.upsertEntry({ declarationId: s(f(body, 'declarationId')), controlRef: s(f(body, 'controlRef')), applicable: f(body, 'applicable') === true, implementation: typeof f(body, 'implementation') === 'string' ? s(f(body, 'implementation')) : null, exclusionReason: typeof f(body, 'exclusionReason') === 'string' ? s(f(body, 'exclusionReason')) : null }, actor)),
  }));
  r.post('soa/propose', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.proposeAcceptance(s(f(body, 'declarationId')), actor)) }));
  r.post('soa/decide', async ({ body, svc, actor }) => ({ ok: true, declaration: await svc.decideDeclaration(s(f(body, 'declarationId')), f(body, 'accept') === true, actor) }));
  r.post('plans', async ({ body, svc, actor }) => ({
    ok: true,
    ...(await svc.registerPlan({ kind: s(f(body, 'kind')), title: s(f(body, 'title')), assetId: typeof f(body, 'assetId') === 'string' ? s(f(body, 'assetId')) : null, rtoClass: s(f(body, 'rtoClass')), ...(typeof f(body, 'testIntervalDays') === 'number' ? { testIntervalDays: f(body, 'testIntervalDays') as number } : {}), ownerRef: s(f(body, 'ownerRef')) }, actor)),
  }));
  r.post('plans/tests', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.scheduleTest(s(f(body, 'planId')), s(f(body, 'plannedOn')), actor)) }));
  r.post('plans/tests/result', async ({ body, svc, actor }) => ({ ok: true, test: await svc.recordTestResult(s(f(body, 'testId')), f(body, 'passed') === true, s(f(body, 'executedOn')), actor) }));
  r.get('plans/due', async ({ svc }) => ({ ok: true, items: await svc.duePlans() }));
}
