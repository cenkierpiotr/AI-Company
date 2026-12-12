import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { IndustryError, type IndustryService } from './service.js';

export interface IndustryIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface IndustryRouteDeps {
  /** undefined = modul wylaczony (INDUSTRY_ENABLED != 1). */
  service?: Pick<IndustryService, 'listPacks' | 'getPack' | 'plan' | 'propose' | 'apply' | 'getState'>;
  authenticate(req: FastifyRequest): Promise<IndustryIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};

const str = (b: unknown, k: string): string | undefined => {
  const v = (b as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === 'string' && v.length > 0 && v.length < 100 ? v : undefined;
};

/** Trasy pakietow branzowych: zmiany tylko rola admin; odczyt dla kazdego zalogowanego. */
export function registerIndustryRoutes(app: FastifyInstance, deps: IndustryRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply, admin: boolean): Promise<IndustryIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (admin && who.role !== 'admin') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do konfiguracji branzy.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  const run = async (reply: FastifyReply, fn: () => Promise<unknown> | unknown): Promise<unknown> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof IndustryError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : 400).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  };

  const route = (method: 'get' | 'post', path: string, admin: boolean, handler: (who: IndustryIdentity, req: FastifyRequest, svc: NonNullable<IndustryRouteDeps['service']>) => Promise<unknown> | unknown): void => {
    app[method](`/api/v1/industry/${path}`, async (req, reply) => {
      const who = await guard(req, reply, admin);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'INDUSTRY_DISABLED' });
      const svc = deps.service;
      return run(reply, () => handler(who, req, svc));
    });
  };

  const human = (w: IndustryIdentity) => ({ kind: 'human' as const, id: w.id });

  route('get', 'packs', false, (_w, _r, s) => ({ ok: true, packs: s.listPacks() }));
  route('get', 'state', false, async (_w, _r, s) => ({ ok: true, ...(await s.getState()) }));
  route('post', 'plan', true, async (_w, req, s) => ({ ok: true, plan: await s.plan(str(req.body, 'industry') ?? '') }));
  route('post', 'propose', true, async (w, req, s) => ({ ok: true, ...(await s.propose({ industry: str(req.body, 'industry') ?? '' }, human(w))) }));
  route('post', 'apply', true, async (w, req, s) => ({ ok: true, ...(await s.apply({ industry: str(req.body, 'industry') ?? '' }, human(w))) }));
}
