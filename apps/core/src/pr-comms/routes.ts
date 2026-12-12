import type { FastifyInstance, FastifyRequest } from 'fastify';
import { DomainError } from '../w53-common/errors.js';
import { flag, registerModuleRoutes, str, type Identity } from '../w53-common/routes.js';
import type { PrService } from './service.js';
import type { Sentiment, StatementKind } from './types.js';

export interface PrRouteDeps {
  /** undefined = modul wylaczony (PR_ENABLED != 1). */
  service?: Pick<PrService, 'draftStatement' | 'submitForApproval' | 'decide' | 'markPublished' | 'recordMention' | 'crisisSignal' | 'list'>;
  authenticate(req: FastifyRequest): Promise<Identity | undefined>;
}

type Svc = NonNullable<PrRouteDeps['service']>;

/** Trasy /api/v1/pr/*: decyzje i publikacja tylko jako czlowiek (admin/approver). */
export function registerPrRoutes(app: FastifyInstance, deps: PrRouteDeps): void {
  const need = (v: string | undefined, label: string): string => {
    if (!v) throw new DomainError('INVALID', `Brak pola: ${label}.`);
    return v;
  };
  registerModuleRoutes<Svc>(app, {
    prefix: 'pr',
    disabledCode: 'PR_DISABLED',
    service: deps.service,
    authenticate: deps.authenticate,
    routes: [
      { method: 'post', path: 'statements', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.draftStatement({ kind: str(body, 'kind') as StatementKind, title: str(body, 'title') ?? '', body: str(body, 'body') ?? '' }, human)) }) },
      { method: 'post', path: 'statements/submit', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.submitForApproval(need(str(body, 'statementId'), 'statementId'), human)) }) },
      { method: 'post', path: 'statements/decide', handler: async ({ body, human, svc }) => ({ ok: true, statement: await svc.decide(need(str(body, 'statementId'), 'statementId'), flag(body, 'approve'), human) }) },
      { method: 'post', path: 'statements/published', handler: async ({ body, human, svc }) => ({ ok: true, statement: await svc.markPublished(need(str(body, 'statementId'), 'statementId'), human) }) },
      { method: 'post', path: 'mentions', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.recordMention({ externalId: str(body, 'externalId') ?? '', source: str(body, 'source') ?? '', headline: str(body, 'headline') ?? '', sentiment: str(body, 'sentiment') as Sentiment }, human)) }) },
      { method: 'get', path: 'statements', handler: async ({ svc }) => ({ ok: true, statements: await svc.list() }) },
      { method: 'get', path: 'crisis-signal', handler: async ({ svc }) => ({ ok: true, ...(await svc.crisisSignal()) }) },
    ],
  });
}
