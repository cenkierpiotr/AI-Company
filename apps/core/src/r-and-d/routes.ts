import type { FastifyInstance, FastifyRequest } from 'fastify';
import { DomainError } from '../w53-common/errors.js';
import { flag, registerModuleRoutes, str, type Identity } from '../w53-common/routes.js';
import type { RndService } from './service.js';

export interface RndRouteDeps {
  /** undefined = modul wylaczony (RND_ENABLED != 1). */
  service?: Pick<RndService, 'registerProject' | 'listProjects' | 'draftFiling' | 'submitForApproval' | 'decide' | 'markFiled' | 'list'>;
  authenticate(req: FastifyRequest): Promise<Identity | undefined>;
}
type Svc = NonNullable<RndRouteDeps['service']>;

/** Trasy /api/v1/rnd/*: decyzje i zlozenie tylko jako czlowiek (admin/approver). */
export function registerRndRoutes(app: FastifyInstance, deps: RndRouteDeps): void {
  const need = (v: string | undefined, label: string): string => {
    if (!v) throw new DomainError('INVALID', `Brak pola: ${label}.`);
    return v;
  };
  registerModuleRoutes<Svc>(app, {
    prefix: 'rnd',
    disabledCode: 'RND_DISABLED',
    service: deps.service,
    authenticate: deps.authenticate,
    routes: [
      { method: 'post', path: 'projects', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.registerProject({ code: str(body, 'code') ?? '', title: str(body, 'title') ?? '', summary: str(body, 'summary') }, human)) }) },
      { method: 'post', path: 'filings', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.draftFiling({ projectId: need(str(body, 'projectId'), 'projectId'), title: str(body, 'title') ?? '', abstract: str(body, 'abstract') ?? '' }, human)) }) },
      { method: 'post', path: 'filings/submit', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.submitForApproval(need(str(body, 'id'), 'id'), human)) }) },
      { method: 'post', path: 'filings/decide', handler: async ({ body, human, svc }) => ({ ok: true, filing: await svc.decide(need(str(body, 'id'), 'id'), flag(body, 'approve'), human) }) },
      { method: 'post', path: 'filings/filed', handler: async ({ body, human, svc }) => ({ ok: true, filing: await svc.markFiled(need(str(body, 'id'), 'id'), human) }) },
      { method: 'get', path: 'projects', handler: async ({ svc }) => ({ ok: true, projects: await svc.listProjects() }) },
      { method: 'get', path: 'filings', handler: async ({ svc }) => ({ ok: true, filings: await svc.list() }) },
    ],
  });
}
