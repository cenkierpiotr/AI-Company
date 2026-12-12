import type { FastifyInstance } from 'fastify';
import { bodyField as f, routeKit, type RouteDeps } from '../mgmt-kit/index.js';
import type { ItsmService } from './service.js';

export type ItsmRouteDeps = RouteDeps<ItsmService>;

const s = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Trasy ITSM (/api/v1/itsm/*): zapis tylko admin/approver; zamkniecia i decyzje o zmianach zawsze jako czlowiek. */
export function registerItsmRoutes(app: FastifyInstance, deps: ItsmRouteDeps): void {
  const r = routeKit<ItsmService>(app, '/api/v1/itsm', 'ITSM_DISABLED', deps);
  r.post('tickets', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.openTicket({ kind: s(f(body, 'kind')), title: s(f(body, 'title')), priority: s(f(body, 'priority')), requesterRef: s(f(body, 'requesterRef')) }, actor)) }));
  r.post('tickets/start', async ({ body, svc, actor }) => ({ ok: true, ticket: await svc.startTicket(s(f(body, 'ticketId')), actor) }));
  r.post('tickets/resolve', async ({ body, svc, actor }) => ({ ok: true, ticket: await svc.resolveTicket(s(f(body, 'ticketId')), actor) }));
  r.post('tickets/close', async ({ body, svc, actor }) => ({ ok: true, ticket: await svc.closeTicket(s(f(body, 'ticketId')), actor) }));
  r.post('changes', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.draftChange({ ticketId: s(f(body, 'ticketId')), risk: s(f(body, 'risk')) }, actor)) }));
  r.post('changes/propose', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.proposeChange(s(f(body, 'changeId')), actor)) }));
  r.post('changes/decide', async ({ body, svc, actor }) => ({ ok: true, change: await svc.decideChange(s(f(body, 'changeId')), f(body, 'approve') === true, actor) }));
  r.post('changes/implemented', async ({ body, svc, actor }) => ({ ok: true, change: await svc.markImplemented(s(f(body, 'changeId')), actor) }));
  r.get('sla/breaches', async ({ svc }) => ({ ok: true, items: await svc.breaches() }));
}
