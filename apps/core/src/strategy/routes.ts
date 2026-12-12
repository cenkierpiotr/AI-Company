import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { StrategyError, type StrategyService } from './service.js';

export interface StrategyIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface StrategyRouteDeps {
  /** undefined = modul wylaczony (STRATEGY_ENABLED != 1). */
  service?: Pick<StrategyService, 'createObjective' | 'addKeyResult' | 'requestActivation' | 'activateObjective' | 'closeObjective' | 'recordProgress' | 'progress' | 'defineKpi' | 'syncKpi' | 'kpiStatuses' | 'checkKpis'>;
  authenticate(req: FastifyRequest): Promise<StrategyIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};
const str = (b: unknown, k: string): string | undefined => {
  const v = (b as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === 'string' && v.length > 0 && v.length < 400 ? v : undefined;
};
const num = (b: unknown, k: string): number => {
  const v = (b as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === 'number' ? v : Number.NaN;
};

/** Trasy strategii: dostep wylacznie rola admin/approver; aktywacja i zamkniecie celu tylko jako czlowiek. */
export function registerStrategyRoutes(app: FastifyInstance, deps: StrategyRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<StrategyIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin' && who.role !== 'approver') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do strategii.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };
  const run = async (reply: FastifyReply, fn: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof StrategyError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  };
  const route = (method: 'get' | 'post', path: string, handler: (who: StrategyIdentity, req: FastifyRequest, svc: NonNullable<StrategyRouteDeps['service']>) => Promise<unknown>): void => {
    app[method](`/api/v1/strategy/${path}`, async (req, reply) => {
      const who = await guard(req, reply);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'STRATEGY_DISABLED' });
      const svc = deps.service;
      return run(reply, () => handler(who, req, svc));
    });
  };
  const human = (w: StrategyIdentity) => ({ kind: 'human' as const, id: w.id });
  const q = (req: FastifyRequest, k: string): string => String((req.query as Record<string, unknown> | undefined)?.[k] ?? '');

  route('post', 'objectives', async (w, r, s) => ({ ok: true, ...(await s.createObjective({ period: str(r.body, 'period') ?? '', title: str(r.body, 'title') ?? '' }, human(w))) }));
  route('post', 'key-results', async (w, r, s) => ({ ok: true, ...(await s.addKeyResult({ objectiveId: str(r.body, 'objectiveId') ?? '', title: str(r.body, 'title') ?? '', targetValue: num(r.body, 'targetValue'), startValue: Number.isNaN(num(r.body, 'startValue')) ? 0 : num(r.body, 'startValue') }, human(w))) }));
  route('post', 'objectives/request-activation', async (w, r, s) => ({ ok: true, ...(await s.requestActivation(str(r.body, 'objectiveId') ?? '', human(w))) }));
  route('post', 'objectives/activate', async (w, r, s) => ({ ok: true, objective: await s.activateObjective(str(r.body, 'objectiveId') ?? '', human(w)) }));
  route('post', 'objectives/close', async (w, r, s) => ({ ok: true, objective: await s.closeObjective(str(r.body, 'objectiveId') ?? '', human(w)) }));
  route('post', 'key-results/progress', async (w, r, s) => ({ ok: true, keyResult: await s.recordProgress(str(r.body, 'keyResultId') ?? '', num(r.body, 'currentValue'), human(w)) }));
  route('get', 'progress', async (_w, r, s) => ({ ok: true, progress: await s.progress(q(r, 'objectiveId')) }));
  route('post', 'kpis', async (w, r, s) => ({ ok: true, ...(await s.defineKpi({ code: str(r.body, 'code') ?? '', name: str(r.body, 'name') ?? '', direction: (str(r.body, 'direction') ?? '') as 'up' | 'down', target: num(r.body, 'target') }, human(w))) }));
  route('post', 'kpis/sync', async (w, r, s) => ({ ok: true, changed: await s.syncKpi(str(r.body, 'kpiId') ?? '', str(r.body, 'period') ?? '', human(w)) }));
  route('post', 'kpis/check', async (w, _r, s) => ({ ok: true, alerts: await s.checkKpis(human(w)) }));
  route('get', 'kpis/status', async (_w, r, s) => ({ ok: true, statuses: await s.kpiStatuses(q(r, 'kpiId')) }));
}
