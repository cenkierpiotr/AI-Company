import type { FastifyInstance } from 'fastify';
import { bodyField as f, routeKit, type RouteDeps } from '../mgmt-kit/index.js';
import type { BhpService } from './service.js';

export type BhpRouteDeps = RouteDeps<BhpService>;

const s = (v: unknown): string => (typeof v === 'string' ? v : '');
const n = (v: unknown): number => (typeof v === 'number' ? v : Number.NaN);

/** Trasy BHP i ESG (/api/v1/bhp/*): zapis tylko admin/approver; zamkniecia, zatwierdzenia i publikacje zawsze jako czlowiek. */
export function registerBhpRoutes(app: FastifyInstance, deps: BhpRouteDeps): void {
  const r = routeKit<BhpService>(app, '/api/v1/bhp', 'BHP_DISABLED', deps);
  r.post('accidents', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.reportAccident({ personRef: s(f(body, 'personRef')), occurredOn: s(f(body, 'occurredOn')), category: s(f(body, 'category')), severity: s(f(body, 'severity')) }, actor)) }));
  r.post('accidents/investigate', async ({ body, svc, actor }) => ({ ok: true, accident: await svc.startInvestigation(s(f(body, 'accidentId')), actor) }));
  r.post('accidents/close', async ({ body, svc, actor }) => ({ ok: true, accident: await svc.closeAccident(s(f(body, 'accidentId')), actor) }));
  r.post('trainings', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.recordTraining({ personRef: s(f(body, 'personRef')), kind: s(f(body, 'kind')), completedOn: s(f(body, 'completedOn')) }, actor)) }));
  r.post('risks', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.assessRisk({ workplace: s(f(body, 'workplace')), hazard: s(f(body, 'hazard')), probability: n(f(body, 'probability')), severity: n(f(body, 'severity')) }, actor)) }));
  r.post('risks/reassess', async ({ body, svc, actor }) => ({ ok: true, assessment: await svc.reassessRisk(s(f(body, 'assessmentId')), { probability: n(f(body, 'probability')), severity: n(f(body, 'severity')) }, actor) }));
  r.post('risks/propose', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.proposeRisk(s(f(body, 'assessmentId')), actor)) }));
  r.post('risks/decide', async ({ body, svc, actor }) => ({ ok: true, assessment: await svc.decideRisk(s(f(body, 'assessmentId')), f(body, 'approve') === true, actor) }));
  r.post('esg', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.recordIndicator({ code: s(f(body, 'code')), name: s(f(body, 'name')), period: s(f(body, 'period')), value: n(f(body, 'value')) }, actor)) }));
  r.post('esg/publish', async ({ body, svc, actor }) => ({ ok: true, indicator: await svc.publishIndicator(s(f(body, 'indicatorId')), actor) }));
  r.get('trainings/expiring', async ({ svc, query }) => ({ ok: true, items: await svc.expiringTrainings(typeof query['withinDays'] === 'string' ? Number(query['withinDays']) : 30) }));
  r.get('accidents/purgeable', async ({ svc }) => ({ ok: true, items: await svc.purgeable() }));
}
