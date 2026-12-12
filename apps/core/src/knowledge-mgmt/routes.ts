import type { FastifyInstance, FastifyRequest } from 'fastify';
import { DomainError } from '../w53-common/errors.js';
import { flag, registerModuleRoutes, str, type Identity } from '../w53-common/routes.js';
import type { KmService } from './service.js';

export interface KmRouteDeps {
  /** undefined = modul wylaczony (KNOWLEDGE_MGMT_ENABLED != 1). */
  service?: Pick<KmService, 'draftArticle' | 'submitForApproval' | 'decide' | 'markPublished' | 'listArticles' | 'stale' | 'askQuestion' | 'answerQuestion' | 'listQuestions'>;
  authenticate(req: FastifyRequest): Promise<Identity | undefined>;
}
type Svc = NonNullable<KmRouteDeps['service']>;

/** Trasy /api/v1/km/*: decyzje i publikacja tylko jako czlowiek (admin/approver). */
export function registerKmRoutes(app: FastifyInstance, deps: KmRouteDeps): void {
  const need = (v: string | undefined, label: string): string => {
    if (!v) throw new DomainError('INVALID', `Brak pola: ${label}.`);
    return v;
  };
  registerModuleRoutes<Svc>(app, {
    prefix: 'km',
    disabledCode: 'KNOWLEDGE_MGMT_DISABLED',
    service: deps.service,
    authenticate: deps.authenticate,
    routes: [
      { method: 'post', path: 'articles', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.draftArticle({ slug: str(body, 'slug') ?? '', title: str(body, 'title') ?? '', body: str(body, 'body') ?? '', ownerRef: str(body, 'ownerRef') ?? '', reviewDue: str(body, 'reviewDue') ?? '' }, human)) }) },
      { method: 'post', path: 'articles/submit', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.submitForApproval(need(str(body, 'id'), 'id'), human)) }) },
      { method: 'post', path: 'articles/decide', handler: async ({ body, human, svc }) => ({ ok: true, article: await svc.decide(need(str(body, 'id'), 'id'), flag(body, 'approve'), human) }) },
      { method: 'post', path: 'articles/published', handler: async ({ body, human, svc }) => ({ ok: true, article: await svc.markPublished(need(str(body, 'id'), 'id'), human) }) },
      { method: 'post', path: 'questions', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.askQuestion(str(body, 'question') ?? '', human)) }) },
      { method: 'post', path: 'questions/answer', handler: async ({ body, human, svc }) => ({ ok: true, question: await svc.answerQuestion(need(str(body, 'id'), 'id'), need(str(body, 'slug'), 'slug'), human) }) },
      { method: 'get', path: 'articles', handler: async ({ svc }) => ({ ok: true, articles: await svc.listArticles() }) },
      { method: 'get', path: 'articles/stale', handler: async ({ svc }) => ({ ok: true, articles: await svc.stale() }) },
      { method: 'get', path: 'questions', handler: async ({ svc }) => ({ ok: true, questions: await svc.listQuestions() }) },
    ],
  });
}
