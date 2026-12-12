import type { FastifyInstance, FastifyRequest } from 'fastify';
import { DomainError } from '../w53-common/errors.js';
import { flag, int, registerModuleRoutes, str, type Identity } from '../w53-common/routes.js';
import type { IrService } from './service.js';
import type { ReportKind } from './types.js';

export interface IrRouteDeps {
  /** undefined = modul wylaczony (INVESTOR_RELATIONS_ENABLED != 1). */
  service?: Pick<IrService, 'draftAnnouncement' | 'submitForApproval' | 'decide' | 'markPublished' | 'addCalendarEntry' | 'upcoming' | 'list'>;
  authenticate(req: FastifyRequest): Promise<Identity | undefined>;
}
type Svc = NonNullable<IrRouteDeps['service']>;

/** Trasy /api/v1/ir/*: decyzje i publikacja tylko jako czlowiek (admin/approver). */
export function registerIrRoutes(app: FastifyInstance, deps: IrRouteDeps): void {
  const need = (v: string | undefined, label: string): string => {
    if (!v) throw new DomainError('INVALID', `Brak pola: ${label}.`);
    return v;
  };
  registerModuleRoutes<Svc>(app, {
    prefix: 'ir',
    disabledCode: 'INVESTOR_RELATIONS_DISABLED',
    service: deps.service,
    authenticate: deps.authenticate,
    routes: [
      { method: 'post', path: 'announcements', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.draftAnnouncement({ title: str(body, 'title') ?? '', body: str(body, 'body') ?? '' }, human)) }) },
      { method: 'post', path: 'announcements/submit', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.submitForApproval(need(str(body, 'id'), 'id'), human)) }) },
      { method: 'post', path: 'announcements/decide', handler: async ({ body, human, svc }) => ({ ok: true, announcement: await svc.decide(need(str(body, 'id'), 'id'), flag(body, 'approve'), human) }) },
      { method: 'post', path: 'announcements/published', handler: async ({ body, human, svc }) => ({ ok: true, announcement: await svc.markPublished(need(str(body, 'id'), 'id'), human) }) },
      { method: 'post', path: 'calendar', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.addCalendarEntry({ kind: str(body, 'kind') as ReportKind, period: str(body, 'period') ?? '', dueDate: str(body, 'dueDate') ?? '', note: str(body, 'note') }, human)) }) },
      { method: 'get', path: 'announcements', handler: async ({ svc }) => ({ ok: true, announcements: await svc.list() }) },
      { method: 'get', path: 'calendar/upcoming', handler: async ({ svc, query }) => ({ ok: true, entries: await svc.upcoming(int(query, 'days')) }) },
    ],
  });
}
