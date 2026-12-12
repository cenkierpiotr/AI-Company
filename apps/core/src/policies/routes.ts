import type { FastifyInstance } from 'fastify';
import { bodyField as f, routeKit, type RouteDeps } from '../mgmt-kit/index.js';
import type { PoliciesService } from './service.js';

export type PoliciesRouteDeps = RouteDeps<PoliciesService>;

const s = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * Trasy polityk (/api/v1/policies/*): zapis tylko admin/approver; publikacja zawsze jako czlowiek.
 * Potwierdzenie zapoznania ('ack') wymaga, by uwierzytelniony czlowiek byl tym pracownikiem (service sprawdza zgodnosc).
 */
export function registerPoliciesRoutes(app: FastifyInstance, deps: PoliciesRouteDeps): void {
  const r = routeKit<PoliciesService>(app, '/api/v1/policies', 'POLICIES_DISABLED', deps);
  r.post('documents', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.registerDocument({ code: s(f(body, 'code')), kind: s(f(body, 'kind')), title: s(f(body, 'title')), ownerRef: s(f(body, 'ownerRef')) }, actor)) }));
  r.post('documents/retire', async ({ body, svc, actor }) => ({ ok: true, doc: await svc.retireDocument(s(f(body, 'documentId')), actor) }));
  r.post('versions', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.draftVersion({ documentId: s(f(body, 'documentId')), contentRef: s(f(body, 'contentRef')) }, actor)) }));
  r.post('versions/propose', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.proposePublication(s(f(body, 'versionId')), actor)) }));
  r.post('versions/decide', async ({ body, svc, actor }) => ({ ok: true, version: await svc.decideVersion(s(f(body, 'versionId')), f(body, 'approve') === true, actor) }));
  r.post('ack', async ({ body, svc, actor }) => ({ ok: true, ...(await svc.acknowledge(s(f(body, 'versionId')), s(f(body, 'employeeRef')), actor)) }));
  r.get('versions/pending', async ({ svc, query }) => ({ ok: true, ...(await svc.pendingAcknowledgements(typeof query['versionId'] === 'string' ? query['versionId'] : '')) }));
}
