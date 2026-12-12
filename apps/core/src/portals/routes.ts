import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PortalsService } from './service.js';
import { PortalsError, type AccountStatus, type DraftKind, type PortalKind } from './types.js';

export interface PortalsIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

type Svc = Pick<PortalsService, 'createAccount' | 'setAccountStatus' | 'view' | 'createDraft' | 'markReadyForReview' | 'discardDraft' | 'listDrafts'>;

export interface PortalsRouteDeps {
  /** undefined = modul wylaczony (PORTALS_ENABLED != 1). */
  service?: Svc;
  authenticate(req: FastifyRequest): Promise<PortalsIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};
const field = (b: unknown, k: string): unknown => (b as Record<string, unknown> | null | undefined)?.[k];
const str = (b: unknown, k: string): string => {
  const v = field(b, k);
  return typeof v === 'string' && v.length < 400 ? v : '';
};

/** Trasy portali (wewnetrzne, dla pracownikow): tylko admin/approver. Brak tras publikacji: portale to odczyt i drafty. */
export function registerPortalsRoutes(app: FastifyInstance, deps: PortalsRouteDeps): void {
  const post = (path: string, handler: (who: PortalsIdentity, body: unknown, svc: Svc) => Promise<unknown>): void => {
    app.post(`/api/v1/portals/${path}`, async (req, reply) => {
      const who = await deps.authenticate(req);
      if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: randomUUID() }));
      if (who.role !== 'admin' && who.role !== 'approver') return send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do portali.', correlation_id: randomUUID() }));
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'PORTALS_DISABLED' });
      try {
        return await handler(who, req.body, deps.service);
      } catch (e) {
        if (e instanceof PortalsError) {
          const status = e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'INVALID' ? 400 : 409;
          return reply.code(status).send({ ok: false, code: e.code, message: e.message });
        }
        throw e;
      }
    });
  };
  const human = (w: PortalsIdentity) => ({ kind: 'human' as const, id: w.id });

  post('accounts', async (w, b, s) => ({ ok: true, ...(await s.createAccount(human(w), { ref: str(b, 'ref'), kind: str(b, 'kind') as PortalKind, subjectRef: str(b, 'subjectRef') })) }));
  post('accounts/status', async (w, b, s) => ({ ok: true, account: await s.setAccountStatus(human(w), str(b, 'accountId'), str(b, 'status') as AccountStatus) }));
  post('view', async (w, b, s) => ({ ok: true, ...(await s.view(human(w), str(b, 'accountId'))) }));
  post('drafts', async (w, b, s) => ({ ok: true, ...(await s.createDraft(human(w), { ref: str(b, 'ref'), accountId: str(b, 'accountId'), draftKind: str(b, 'draftKind') as DraftKind, topicCode: str(b, 'topicCode'), noteRef: str(b, 'noteRef') || null })) }));
  post('drafts/ready', async (w, b, s) => ({ ok: true, ...(await s.markReadyForReview(human(w), str(b, 'draftId'))) }));
  post('drafts/discard', async (w, b, s) => ({ ok: true, draft: await s.discardDraft(human(w), str(b, 'draftId')) }));
  post('drafts/list', async (_w, b, s) => ({ ok: true, drafts: await s.listDrafts(str(b, 'accountId')) }));
}
