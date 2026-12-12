import type { FastifyInstance, FastifyRequest } from 'fastify';
import { DomainError } from '../w53-common/errors.js';
import { flag, registerModuleRoutes, str, type Identity } from '../w53-common/routes.js';
import type { BiService } from './service.js';

export interface BiRouteDeps {
  /** undefined = modul wylaczony (BI_ENABLED != 1). */
  service?: Pick<BiService, 'defineMetric' | 'recordValue' | 'listMetrics' | 'listValues' | 'draftReport' | 'submitForApproval' | 'decide' | 'markPublished' | 'listReports'>;
  authenticate(req: FastifyRequest): Promise<Identity | undefined>;
}
type Svc = NonNullable<BiRouteDeps['service']>;

/** Trasy /api/v1/bi/*: decyzje i publikacja tylko jako czlowiek (admin/approver). */
export function registerBiRoutes(app: FastifyInstance, deps: BiRouteDeps): void {
  const need = (v: string | undefined, label: string): string => {
    if (!v) throw new DomainError('INVALID', `Brak pola: ${label}.`);
    return v;
  };
  const num = (b: unknown): number => {
    const v = (b as Record<string, unknown> | null | undefined)?.['value'];
    if (typeof v !== 'number') throw new DomainError('INVALID', 'Brak pola: value.');
    return v;
  };
  registerModuleRoutes<Svc>(app, {
    prefix: 'bi',
    disabledCode: 'BI_DISABLED',
    service: deps.service,
    authenticate: deps.authenticate,
    routes: [
      { method: 'post', path: 'metrics', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.defineMetric({ code: str(body, 'code') ?? '', name: str(body, 'name') ?? '', unit: str(body, 'unit'), description: str(body, 'description') }, human)) }) },
      { method: 'post', path: 'metrics/values', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.recordValue({ code: str(body, 'code') ?? '', period: str(body, 'period') ?? '', value: num(body) }, human)) }) },
      { method: 'post', path: 'reports', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.draftReport({ title: str(body, 'title') ?? '', period: str(body, 'period') ?? '', body: str(body, 'body') ?? '' }, human)) }) },
      { method: 'post', path: 'reports/submit', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.submitForApproval(need(str(body, 'id'), 'id'), human)) }) },
      { method: 'post', path: 'reports/decide', handler: async ({ body, human, svc }) => ({ ok: true, report: await svc.decide(need(str(body, 'id'), 'id'), flag(body, 'approve'), human) }) },
      { method: 'post', path: 'reports/published', handler: async ({ body, human, svc }) => ({ ok: true, report: await svc.markPublished(need(str(body, 'id'), 'id'), human) }) },
      { method: 'get', path: 'metrics', handler: async ({ svc }) => ({ ok: true, metrics: await svc.listMetrics() }) },
      { method: 'get', path: 'metrics/values', handler: async ({ svc, query }) => ({ ok: true, values: await svc.listValues(need(str(query, 'code'), 'code')) }) },
      { method: 'get', path: 'reports', handler: async ({ svc }) => ({ ok: true, reports: await svc.listReports() }) },
    ],
  });
}
