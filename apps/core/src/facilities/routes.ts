import type { FastifyInstance, FastifyRequest } from 'fastify';
import { DomainError } from '../w53-common/errors.js';
import { flag, int, registerModuleRoutes, str, type Identity } from '../w53-common/routes.js';
import type { FacilitiesService } from './service.js';
import type { LeaseDirection, RequestCategory } from './types.js';

export interface FacilitiesRouteDeps {
  /** undefined = modul wylaczony (FACILITIES_ENABLED != 1). */
  service?: Pick<FacilitiesService, 'reportRequest' | 'startRequest' | 'closeRequest' | 'listRequests' | 'draftLease' | 'submitLease' | 'decideLease' | 'markLeaseSigned' | 'listLeases' | 'expiringLeases'>;
  authenticate(req: FastifyRequest): Promise<Identity | undefined>;
}
type Svc = NonNullable<FacilitiesRouteDeps['service']>;

/** Trasy /api/v1/facilities/*: zamykanie zgloszen, decyzje i podpis najmu tylko jako czlowiek (admin/approver). */
export function registerFacilitiesRoutes(app: FastifyInstance, deps: FacilitiesRouteDeps): void {
  const need = (v: string | undefined, label: string): string => {
    if (!v) throw new DomainError('INVALID', `Brak pola: ${label}.`);
    return v;
  };
  registerModuleRoutes<Svc>(app, {
    prefix: 'facilities',
    disabledCode: 'FACILITIES_DISABLED',
    service: deps.service,
    authenticate: deps.authenticate,
    routes: [
      { method: 'post', path: 'requests', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.reportRequest({ ref: str(body, 'ref') ?? '', site: str(body, 'site') ?? '', category: str(body, 'category') as RequestCategory, description: str(body, 'description') ?? '' }, human)) }) },
      { method: 'post', path: 'requests/start', handler: async ({ body, human, svc }) => ({ ok: true, request: await svc.startRequest(need(str(body, 'id'), 'id'), human) }) },
      { method: 'post', path: 'requests/close', handler: async ({ body, human, svc }) => ({ ok: true, request: await svc.closeRequest(need(str(body, 'id'), 'id'), str(body, 'outcome') as 'done' | 'cancelled', human) }) },
      { method: 'post', path: 'leases', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.draftLease({ property: str(body, 'property') ?? '', counterparty: str(body, 'counterparty') ?? '', direction: str(body, 'direction') as LeaseDirection, startDate: str(body, 'startDate') ?? '', endDate: str(body, 'endDate') ?? '', docRef: str(body, 'docRef') ?? '' }, human)) }) },
      { method: 'post', path: 'leases/submit', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.submitLease(need(str(body, 'id'), 'id'), human)) }) },
      { method: 'post', path: 'leases/decide', handler: async ({ body, human, svc }) => ({ ok: true, lease: await svc.decideLease(need(str(body, 'id'), 'id'), flag(body, 'approve'), human) }) },
      { method: 'post', path: 'leases/signed', handler: async ({ body, human, svc }) => ({ ok: true, lease: await svc.markLeaseSigned(need(str(body, 'id'), 'id'), human) }) },
      { method: 'get', path: 'requests', handler: async ({ svc }) => ({ ok: true, requests: await svc.listRequests() }) },
      { method: 'get', path: 'leases', handler: async ({ svc }) => ({ ok: true, leases: await svc.listLeases() }) },
      { method: 'get', path: 'leases/expiring', handler: async ({ svc, query }) => ({ ok: true, leases: await svc.expiringLeases(int(query, 'days')) }) },
    ],
  });
}
