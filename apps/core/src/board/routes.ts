import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { BoardError, type BoardService } from './service.js';
import type { VoteChoice } from './types.js';

export interface BoardIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface BoardRouteDeps {
  /** undefined = modul wylaczony (BOARD_ENABLED != 1). */
  service?: Pick<BoardService, 'addMember' | 'draftResolution' | 'openVoting' | 'castVote' | 'tally' | 'closeVoting' | 'requestResolutionSignature' | 'signResolution' | 'scheduleMeeting' | 'markHeld' | 'draftMinutes' | 'requestMinutesSignature' | 'signMinutes' | 'register'>;
  authenticate(req: FastifyRequest): Promise<BoardIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};
const str = (b: unknown, k: string): string | undefined => {
  const v = (b as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === 'string' && v.length > 0 && v.length < 20_001 ? v : undefined;
};

/** Trasy zarzadu: dostep wylacznie rola admin/approver; glos i podpis tylko jako czlowiek (tozsamosc z sesji). */
export function registerBoardRoutes(app: FastifyInstance, deps: BoardRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<BoardIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin' && who.role !== 'approver') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do zarzadu.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };
  const run = async (reply: FastifyReply, fn: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof BoardError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  };
  const route = (method: 'get' | 'post', path: string, handler: (who: BoardIdentity, req: FastifyRequest, svc: NonNullable<BoardRouteDeps['service']>) => Promise<unknown>): void => {
    app[method](`/api/v1/board/${path}`, async (req, reply) => {
      const who = await guard(req, reply);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'BOARD_DISABLED' });
      const svc = deps.service;
      return run(reply, () => handler(who, req, svc));
    });
  };
  const human = (w: BoardIdentity) => ({ kind: 'human' as const, id: w.id });
  const q = (req: FastifyRequest, k: string): string => String((req.query as Record<string, unknown> | undefined)?.[k] ?? '');

  route('post', 'members', async (w, r, s) => ({ ok: true, ...(await s.addMember(str(r.body, 'memberRef') ?? '', human(w))) }));
  route('post', 'resolutions', async (w, r, s) => ({ ok: true, ...(await s.draftResolution({ title: str(r.body, 'title') ?? '', body: str(r.body, 'body') ?? '' }, human(w))) }));
  route('get', 'resolutions', async (_w, _r, s) => ({ ok: true, resolutions: await s.register() }));
  route('post', 'resolutions/open-voting', async (w, r, s) => ({ ok: true, resolution: await s.openVoting(str(r.body, 'resolutionId') ?? '', human(w)) }));
  route('post', 'resolutions/vote', async (w, r, s) => ({ ok: true, ...(await s.castVote(str(r.body, 'resolutionId') ?? '', (str(r.body, 'choice') ?? '') as VoteChoice, human(w))) }));
  route('get', 'resolutions/tally', async (_w, r, s) => ({ ok: true, tally: await s.tally(q(r, 'resolutionId')) }));
  route('post', 'resolutions/close-voting', async (w, r, s) => ({ ok: true, resolution: await s.closeVoting(str(r.body, 'resolutionId') ?? '', human(w)) }));
  route('post', 'resolutions/request-signature', async (w, r, s) => ({ ok: true, ...(await s.requestResolutionSignature(str(r.body, 'resolutionId') ?? '', human(w))) }));
  route('post', 'resolutions/sign', async (w, r, s) => ({ ok: true, resolution: await s.signResolution(str(r.body, 'resolutionId') ?? '', human(w)) }));
  route('post', 'meetings', async (w, r, s) => ({ ok: true, ...(await s.scheduleMeeting({ scheduledAt: str(r.body, 'scheduledAt') ?? '', agenda: str(r.body, 'agenda') ?? '' }, human(w))) }));
  route('post', 'meetings/held', async (w, r, s) => ({ ok: true, meeting: await s.markHeld(str(r.body, 'meetingId') ?? '', human(w)) }));
  route('post', 'minutes', async (w, r, s) => ({ ok: true, ...(await s.draftMinutes(str(r.body, 'meetingId') ?? '', str(r.body, 'body') ?? '', human(w))) }));
  route('post', 'minutes/request-signature', async (w, r, s) => ({ ok: true, ...(await s.requestMinutesSignature(str(r.body, 'minutesId') ?? '', human(w))) }));
  route('post', 'minutes/sign', async (w, r, s) => ({ ok: true, minutes: await s.signMinutes(str(r.body, 'minutesId') ?? '', human(w)) }));
}
