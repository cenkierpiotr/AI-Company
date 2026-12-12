import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AgileError, type AgileService } from './service.js';

export interface AgileIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface AgileRouteDeps {
  /** undefined = modul wylaczony (AGILE_ENABLED != 1). */
  service?: Pick<
    AgileService,
    | 'addItem' | 'reprioritize' | 'createSprint' | 'assignItem' | 'startSprint' | 'markDone' | 'proposeSprintClose' | 'closeSprint'
    | 'velocity' | 'burndown' | 'openRetro' | 'addRetroItem' | 'decideAction' | 'closeRetro'
  >;
  authenticate(req: FastifyRequest): Promise<AgileIdentity | undefined>;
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

/** Trasy AGILE: wylacznie role admin/approver; decyzje (start/zamkniecie sprintu, akcje retro) zawsze jako czlowiek. */
export function registerAgileRoutes(app: FastifyInstance, deps: AgileRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<AgileIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin' && who.role !== 'approver') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do AGILE.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };
  type Handler = (a: { kind: 'human'; id: string }, b: unknown, s: NonNullable<AgileRouteDeps['service']>) => Promise<unknown>;
  const wrap = (handler: Handler) => async (req: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
    const who = await guard(req, reply);
    if (!who) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'AGILE_DISABLED' });
    try {
      return await handler({ kind: 'human', id: who.id }, { ...(req.query as object), ...((req.body as object | null) ?? {}) }, deps.service);
    } catch (e) {
      if (e instanceof AgileError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  };
  const post = (path: string, h: Handler): void => {
    app.post(`/api/v1/agile/${path}`, wrap(h));
  };
  const get = (path: string, h: Handler): void => {
    app.get(`/api/v1/agile/${path}`, wrap(h));
  };

  post('items', async (a, b, s) => ({ ok: true, ...(await s.addItem({ projectId: str(b, 'projectId'), title: str(b, 'title'), description: str(b, 'description'), points: num(b, 'points'), priority: (b as { priority?: unknown } | null)?.priority === undefined ? undefined : num(b, 'priority') }, a)) }));
  post('items/reprioritize', async (a, b, s) => ({ ok: true, item: await s.reprioritize(str(b, 'itemId'), num(b, 'priority'), a) }));
  post('items/done', async (a, b, s) => ({ ok: true, item: await s.markDone(str(b, 'itemId'), a) }));
  post('sprints', async (a, b, s) => ({ ok: true, ...(await s.createSprint({ projectId: str(b, 'projectId'), name: str(b, 'name'), goal: str(b, 'goal'), startOn: str(b, 'startOn'), endOn: str(b, 'endOn') }, a)) }));
  post('sprints/assign', async (a, b, s) => ({ ok: true, item: await s.assignItem(str(b, 'sprintId'), str(b, 'itemId'), a) }));
  post('sprints/start', async (a, b, s) => ({ ok: true, sprint: await s.startSprint(str(b, 'sprintId'), a) }));
  post('sprints/propose-close', async (a, b, s) => ({ ok: true, ...(await s.proposeSprintClose(str(b, 'sprintId'), a)) }));
  post('sprints/close', async (a, b, s) => ({ ok: true, sprint: await s.closeSprint(str(b, 'sprintId'), a) }));
  get('sprints/velocity', async (_a, b, s) => ({ ok: true, ...(await s.velocity(str(b, 'sprintId'))) }));
  get('sprints/burndown', async (_a, b, s) => ({ ok: true, points: await s.burndown(str(b, 'sprintId')) }));
  post('retros', async (a, b, s) => ({ ok: true, ...(await s.openRetro(str(b, 'sprintId'), a)) }));
  post('retros/items', async (a, b, s) => ({ ok: true, ...(await s.addRetroItem(str(b, 'retroId'), str(b, 'kind') as never, str(b, 'body'), a)) }));
  post('retros/actions/decide', async (a, b, s) => ({ ok: true, item: await s.decideAction(str(b, 'itemId'), (b as { approve?: unknown } | null)?.approve === true, a) }));
  post('retros/close', async (a, b, s) => ({ ok: true, retro: await s.closeRetro(str(b, 'retroId'), a) }));
}
