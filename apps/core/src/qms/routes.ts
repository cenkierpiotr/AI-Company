import type { FastifyInstance } from 'fastify';
import { bodyField as f, routeKit, type RouteDeps } from '../mgmt-kit/index.js';
import type { QmsService } from './service.js';

export type QmsRouteDeps = RouteDeps<QmsService>;

const s = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Trasy QMS (/api/v1/qms/*): zapis tylko admin/approver; zamkniecia, weryfikacje i zatwierdzenia zawsze jako czlowiek. */
export function registerQmsRoutes(app: FastifyInstance, deps: QmsRouteDeps): void {
  const r = routeKit<QmsService>(app, '/api/v1/qms', 'QMS_DISABLED', deps);
  r.post('nc', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.reportNc({ kind: s(f(body, 'kind')), title: s(f(body, 'title')), severity: s(f(body, 'severity')), ownerRef: s(f(body, 'ownerRef')) }, actor)) }));
  r.post('nc/close', async ({ body, svc, actor }) => ({ ok: true, nc: await svc.closeNc(s(f(body, 'ncId')), actor) }));
  r.post('capa', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.addCapa({ ncId: s(f(body, 'ncId')), kind: s(f(body, 'kind')), title: s(f(body, 'title')), ownerRef: s(f(body, 'ownerRef')), dueOn: s(f(body, 'dueOn')) }, actor)) }));
  r.post('capa/advance', async ({ body, svc, actor }) => ({ ok: true, capa: await svc.advanceCapa(s(f(body, 'capaId')), s(f(body, 'status')), actor) }));
  r.post('capa/verify', async ({ body, svc, actor }) => ({ ok: true, capa: await svc.verifyCapa(s(f(body, 'capaId')), actor) }));
  r.post('reviews', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.createReview(s(f(body, 'period')), actor)) }));
  r.post('reviews/propose', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.proposeReview(s(f(body, 'reviewId')), actor)) }));
  r.post('reviews/decide', async ({ body, svc, actor }) => ({ ok: true, review: await svc.decideReview(s(f(body, 'reviewId')), f(body, 'approve') === true, actor) }));
  r.get('capa/overdue', async ({ svc }) => ({ ok: true, items: await svc.overdueCapas() }));
}
