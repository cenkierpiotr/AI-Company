import type { FastifyInstance, FastifyRequest } from 'fastify';
import { DomainError } from '../w53-common/errors.js';
import { flag, int, registerModuleRoutes, str, type Identity } from '../w53-common/routes.js';
import type { GroupService } from './service.js';

export interface GroupRouteDeps {
  /** undefined = modul wylaczony (GROUP_ENABLED != 1). */
  service?: Pick<GroupService, 'addEntity' | 'tree' | 'draftSettlement' | 'submitForApproval' | 'decide' | 'markSettled' | 'listSettlements'>;
  authenticate(req: FastifyRequest): Promise<Identity | undefined>;
}
type Svc = NonNullable<GroupRouteDeps['service']>;

/** Trasy /api/v1/group/*: decyzje i rozliczenie tylko jako czlowiek (admin/approver). */
export function registerGroupRoutes(app: FastifyInstance, deps: GroupRouteDeps): void {
  const need = (v: string | undefined, label: string): string => {
    if (!v) throw new DomainError('INVALID', `Brak pola: ${label}.`);
    return v;
  };
  registerModuleRoutes<Svc>(app, {
    prefix: 'group',
    disabledCode: 'GROUP_DISABLED',
    service: deps.service,
    authenticate: deps.authenticate,
    routes: [
      { method: 'post', path: 'entities', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.addEntity({ code: str(body, 'code') ?? '', name: str(body, 'name') ?? '', parentCode: str(body, 'parentCode'), ownershipPct: int(body, 'ownershipPct') ?? -1 }, human)) }) },
      { method: 'post', path: 'settlements', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.draftSettlement({ fromCode: str(body, 'fromCode') ?? '', toCode: str(body, 'toCode') ?? '', docRef: str(body, 'docRef') ?? '', description: str(body, 'description') ?? '' }, human)) }) },
      { method: 'post', path: 'settlements/submit', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.submitForApproval(need(str(body, 'id'), 'id'), human)) }) },
      { method: 'post', path: 'settlements/decide', handler: async ({ body, human, svc }) => ({ ok: true, settlement: await svc.decide(need(str(body, 'id'), 'id'), flag(body, 'approve'), human) }) },
      { method: 'post', path: 'settlements/settled', handler: async ({ body, human, svc }) => ({ ok: true, settlement: await svc.markSettled(need(str(body, 'id'), 'id'), human) }) },
      { method: 'get', path: 'tree', handler: async ({ svc }) => ({ ok: true, tree: await svc.tree() }) },
      { method: 'get', path: 'settlements', handler: async ({ svc }) => ({ ok: true, settlements: await svc.listSettlements() }) },
    ],
  });
}
