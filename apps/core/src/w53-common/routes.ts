import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { DomainError, type Actor } from './errors.js';

export interface Identity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface RouteCtx<S> {
  who: Identity;
  human: Actor;
  body: unknown;
  query: unknown;
  svc: S;
}

export interface RouteSpec<S> {
  method: 'post' | 'get';
  path: string;
  handler(ctx: RouteCtx<S>): Promise<unknown>;
}

export interface ModuleRoutesOpts<S> {
  /** Prefiks, np. "pr" => /api/v1/pr/<path>. */
  prefix: string;
  /** Kod odpowiedzi gdy modul wylaczony, np. PR_DISABLED. */
  disabledCode: string;
  /** undefined = modul wylaczony flaga env. */
  service?: S;
  authenticate(req: FastifyRequest): Promise<Identity | undefined>;
  routes: RouteSpec<S>[];
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};

const field = (b: unknown, k: string): unknown => (b as Record<string, unknown> | null | undefined)?.[k];

export const str = (b: unknown, k: string): string | undefined => {
  const v = field(b, k);
  return typeof v === 'string' && v.length > 0 && v.length < 4000 ? v : undefined;
};
export const int = (b: unknown, k: string): number | undefined => {
  const v = field(b, k);
  return typeof v === 'number' && Number.isInteger(v) ? v : undefined;
};
export const flag = (b: unknown, k: string): boolean => field(b, k) === true;

/**
 * Trasy modulu: zapis (POST) tylko admin/approver, odczyt (GET) rowniez viewer; compliance bez dostepu.
 * Bledy domenowe mapowane na 400/403/404/409; dane osobowe nigdy w odpowiedziach (tylko identyfikatory).
 */
export function registerModuleRoutes<S>(app: FastifyInstance, o: ModuleRoutesOpts<S>): void {
  for (const r of o.routes) {
    const url = `/api/v1/${o.prefix}/${r.path}`;
    app[r.method](url, async (req, reply) => {
      const cid = randomUUID();
      const who = await o.authenticate(req);
      if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      const allowed = who.role === 'admin' || who.role === 'approver' || (r.method === 'get' && who.role === 'viewer');
      if (!allowed) return send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien.', correlation_id: cid }));
      if (!o.service) return reply.code(409).send({ ok: false, code: o.disabledCode });
      try {
        return await r.handler({ who, human: { kind: 'human', id: who.id }, body: req.body, query: req.query, svc: o.service });
      } catch (e) {
        if (e instanceof DomainError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
        throw e;
      }
    });
  }
}
