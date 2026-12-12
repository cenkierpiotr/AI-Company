import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { HrError, type HrService } from './service.js';
import { LEGAL_BASES, type LegalBasis } from './types.js';

export interface HrIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface HrRouteDeps {
  /** undefined = modul wylaczony (HR_ENABLED != 1). */
  service?: Pick<HrService, 'openPosition' | 'registerCandidate' | 'screenCandidate' | 'scheduleInterview' | 'proposeOffer' | 'decideOffer' | 'startOnboarding' | 'requestLeave' | 'approveLeave' | 'eraseSubject'>;
  authenticate(req: FastifyRequest): Promise<HrIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};

const str = (b: unknown, k: string): string | undefined => {
  const v = (b as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === 'string' && v.length > 0 && v.length < 400 ? v : undefined;
};

/** Trasy HR: dane osobowe nigdy w odpowiedziach (tylko identyfikatory); decyzje wylacznie rola admin/approver. */
export function registerHrRoutes(app: FastifyInstance, deps: HrRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<HrIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin' && who.role !== 'approver') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do HR.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  const run = async (reply: FastifyReply, fn: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof HrError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  };

  const post = (path: string, handler: (who: HrIdentity, body: unknown, svc: NonNullable<HrRouteDeps['service']>) => Promise<unknown>): void => {
    app.post(`/api/v1/hr/${path}`, async (req, reply) => {
      const who = await guard(req, reply);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'HR_DISABLED' });
      const svc = deps.service;
      return run(reply, () => handler(who, req.body, svc));
    });
  };

  const human = (w: HrIdentity) => ({ kind: 'human' as const, id: w.id });

  post('positions', async (w, b, s) => ({ ok: true, position: await s.openPosition(str(b, 'title') ?? '', human(w)) }));
  post('candidates', async (w, b, s) => {
    const basis = str(b, 'legalBasis') as LegalBasis | undefined;
    if (!basis || !LEGAL_BASES.includes(basis)) throw new HrError('INVALID', 'Brak podstawy prawnej.');
    return { ok: true, ...(await s.registerCandidate({ positionId: str(b, 'positionId') ?? '', personRef: str(b, 'personRef') ?? '', legalBasis: basis }, human(w))) };
  });
  post('interviews', async (w, b, s) => ({ ok: true, ...(await s.scheduleInterview(str(b, 'candidateId') ?? '', str(b, 'slotAt') ?? '', human(w))) }));
  post('offers/propose', async (w, b, s) => ({ ok: true, ...(await s.proposeOffer(str(b, 'candidateId') ?? '', human(w))) }));
  post('offers/decide', async (w, b, s) => ({ ok: true, candidate: await s.decideOffer(str(b, 'candidateId') ?? '', (b as { accepted?: unknown } | null)?.accepted === true, human(w)) }));
  post('onboarding', async (w, b, s) => ({ ok: true, ...(await s.startOnboarding(str(b, 'personId') ?? '', human(w))) }));
  post('leave', async (w, b, s) => ({ ok: true, ...(await s.requestLeave({ personId: str(b, 'personId') ?? '', fromDate: str(b, 'fromDate') ?? '', toDate: str(b, 'toDate') ?? '' }, human(w))) }));
  post('leave/decide', async (w, b, s) => ({ ok: true, leave: await s.approveLeave(str(b, 'leaveId') ?? '', (b as { approve?: unknown } | null)?.approve === true, human(w)) }));
  post('erase', async (w, b, s) => ({ ok: true, ...(await s.eraseSubject(str(b, 'personRef') ?? '', human(w))) }));
}
