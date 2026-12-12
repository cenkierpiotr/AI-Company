import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { PmoError, type PmoService } from './service.js';

export interface PmoIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface PmoRouteDeps {
  /** undefined = modul wylaczony (PMO_ENABLED != 1). */
  service?: Pick<
    PmoService,
    | 'registerRisk' | 'reassessRisk' | 'setMitigation' | 'acceptRisk' | 'closeRisk' | 'addStakeholder' | 'draftCommPlan' | 'approveCommItem' | 'eraseSubject'
    | 'submitChange' | 'decideChange' | 'openRetro' | 'addRetroItem' | 'closeRetro' | 'proposeLesson' | 'decideLesson' | 'publishLesson'
  >;
  authenticate(req: FastifyRequest): Promise<PmoIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};
const str = (b: unknown, k: string): string => {
  const v = (b as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === 'string' && v.length < 4100 ? v : '';
};
const num = (b: unknown, k: string): number => Number((b as Record<string, unknown> | null | undefined)?.[k]);

/** Trasy PMO: wylacznie role admin/approver; decyzje zawsze jako czlowiek (analiza wplywu idzie przez agenta, nie przez HTTP). */
export function registerPmoRoutes(app: FastifyInstance, deps: PmoRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<PmoIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin' && who.role !== 'approver') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do PMO.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };
  const post = (path: string, handler: (a: { kind: 'human'; id: string }, b: unknown, s: NonNullable<PmoRouteDeps['service']>) => Promise<unknown>): void => {
    app.post(`/api/v1/pmo/${path}`, async (req, reply) => {
      const who = await guard(req, reply);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'PMO_DISABLED' });
      try {
        return await handler({ kind: 'human', id: who.id }, req.body, deps.service);
      } catch (e) {
        if (e instanceof PmoError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
        throw e;
      }
    });
  };

  post('risks', async (a, b, s) => ({ ok: true, ...(await s.registerRisk({ projectId: str(b, 'projectId'), title: str(b, 'title'), category: str(b, 'category') as never, probability: num(b, 'probability'), impact: num(b, 'impact') }, a)) }));
  post('risks/reassess', async (a, b, s) => ({ ok: true, risk: await s.reassessRisk(str(b, 'riskId'), num(b, 'probability'), num(b, 'impact'), a) }));
  post('risks/mitigation', async (a, b, s) => ({ ok: true, risk: await s.setMitigation(str(b, 'riskId'), str(b, 'mitigation'), a) }));
  post('risks/accept', async (a, b, s) => ({ ok: true, risk: await s.acceptRisk(str(b, 'riskId'), a) }));
  post('risks/close', async (a, b, s) => ({ ok: true, risk: await s.closeRisk(str(b, 'riskId'), a) }));
  post('stakeholders', async (a, b, s) => ({ ok: true, ...(await s.addStakeholder({ projectId: str(b, 'projectId'), personRef: str(b, 'personRef'), role: str(b, 'role') as never, influence: num(b, 'influence'), interest: num(b, 'interest') }, a)) }));
  post('comm-plan/draft', async (a, b, s) => ({ ok: true, ...(await s.draftCommPlan(str(b, 'projectId'), a)) }));
  post('comm-plan/approve', async (a, b, s) => ({ ok: true, item: await s.approveCommItem(str(b, 'itemId'), a) }));
  post('erase', async (a, b, s) => ({ ok: true, ...(await s.eraseSubject(str(b, 'personRef'), a)) }));
  post('changes', async (a, b, s) => ({ ok: true, ...(await s.submitChange({ projectId: str(b, 'projectId'), title: str(b, 'title'), description: str(b, 'description') }, a)) }));
  post('changes/decide', async (a, b, s) => ({ ok: true, change: await s.decideChange(str(b, 'changeId'), (b as { approve?: unknown } | null)?.approve === true, a) }));
  post('retros', async (a, b, s) => ({ ok: true, ...(await s.openRetro(str(b, 'projectId'), str(b, 'heldOn'), a)) }));
  post('retros/items', async (a, b, s) => ({ ok: true, ...(await s.addRetroItem(str(b, 'retroId'), str(b, 'kind') as never, str(b, 'body'), a)) }));
  post('retros/close', async (a, b, s) => ({ ok: true, retro: await s.closeRetro(str(b, 'retroId'), a) }));
  post('lessons', async (a, b, s) => ({ ok: true, ...(await s.proposeLesson(str(b, 'retroId'), str(b, 'title'), str(b, 'body'), a)) }));
  post('lessons/decide', async (a, b, s) => ({ ok: true, lesson: await s.decideLesson(str(b, 'lessonId'), (b as { approve?: unknown } | null)?.approve === true, a) }));
  post('lessons/publish', async (a, b, s) => ({ ok: true, lesson: await s.publishLesson(str(b, 'lessonId'), a) }));
}
