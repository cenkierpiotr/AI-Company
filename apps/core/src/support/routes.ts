import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { SupportService } from './service.js';
import { EXCEPTION_KINDS, SupportError, type Actor, type TicketStatus } from './types.js';

const STATUSES: readonly TicketStatus[] = ['open', 'escalated', 'resolved'];

export interface SupportIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface SupportRouteDeps {
  /** undefined = modul wylaczony (SUPPORT_ENABLED != 1). */
  service?: Pick<SupportService, 'openTicket' | 'classify' | 'escalate' | 'resolve' | 'proposeException' | 'decideException' | 'draftReply' | 'decideReply' | 'list' | 'get'>;
  authenticate(req: FastifyRequest): Promise<SupportIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};

const HTTP: Record<string, number> = { NOT_FOUND: 404, FORBIDDEN: 403, INVALID: 400, UNKNOWN_CHANNEL: 400, ALREADY_DECIDED: 409, ALREADY_RESOLVED: 409 };

export function registerSupportRoutes(app: FastifyInstance, deps: SupportRouteDeps): void {
  /** mode: read = admin/approver/viewer, write = admin/approver. compliance nie ma dostepu. */
  const guard = async (req: FastifyRequest, reply: FastifyReply, mode: 'read' | 'write'): Promise<SupportIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    const allowed = mode === 'read' ? who.role !== 'compliance' : who.role === 'admin' || who.role === 'approver';
    if (!allowed) {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  const human = (who: SupportIdentity): Actor => ({ kind: 'human', id: who.id });
  const fail = (reply: FastifyReply, e: unknown): FastifyReply => {
    if (e instanceof SupportError) return reply.code(HTTP[e.code] ?? 400).send({ ok: false, code: e.code });
    throw e;
  };
  const idParam = (req: FastifyRequest): string => String((req.params as { id?: string }).id ?? '');
  const body = (req: FastifyRequest): Record<string, unknown> => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});
  const text = (v: unknown): string => (typeof v === 'string' ? v : '');

  app.post('/api/v1/support/tickets', async (req, reply) => {
    const who = await guard(req, reply, 'write');
    if (!who) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'SUPPORT_DISABLED' });
    const b = body(req);
    try {
      const r = await deps.service.openTicket(human(who), {
        channel: text(b['channel']) as 'email' | 'sms',
        from: text(b['from']),
        subject: text(b['subject']),
        body: text(b['body']),
        externalId: text(b['externalId']),
        ...(typeof b['orderRef'] === 'string' ? { orderRef: b['orderRef'] } : {}),
      });
      return reply.code(r.created ? 201 : 200).send({ ok: true, created: r.created, ticket: r.ticket });
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.get('/api/v1/support/tickets', async (req, reply) => {
    if (!(await guard(req, reply, 'read'))) return reply;
    if (!deps.service) return { enabled: false, items: [] };
    const q = req.query as { status?: string; limit?: string } | undefined;
    const status = STATUSES.find((s) => s === q?.status);
    const raw = Number(q?.limit ?? 50);
    const limit = Number.isInteger(raw) ? Math.min(200, Math.max(1, raw)) : 50;
    return { enabled: true, items: await deps.service.list(status, limit) };
  });

  for (const action of ['classify', 'escalate', 'resolve'] as const) {
    app.post(`/api/v1/support/tickets/:id/${action}`, async (req, reply) => {
      const who = await guard(req, reply, 'write');
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'SUPPORT_DISABLED' });
      try {
        const id = idParam(req);
        const t = action === 'classify' ? await deps.service.classify(human(who), id) : action === 'resolve' ? await deps.service.resolve(human(who), id) : await deps.service.escalate(human(who), id, text(body(req)['reason']));
        return { ok: true, ticket: t };
      } catch (e) {
        return fail(reply, e);
      }
    });
  }

  app.post('/api/v1/support/tickets/:id/exceptions', async (req, reply) => {
    const who = await guard(req, reply, 'write');
    if (!who) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'SUPPORT_DISABLED' });
    const kind = text(body(req)['kind']);
    if (!(EXCEPTION_KINDS as readonly string[]).includes(kind)) return reply.code(400).send({ ok: false, code: 'INVALID' });
    try {
      return reply.code(202).send({ ok: true, exception: await deps.service.proposeException(human(who), idParam(req), kind as (typeof EXCEPTION_KINDS)[number]) });
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post('/api/v1/support/exceptions/:id/decide', async (req, reply) => {
    const who = await guard(req, reply, 'write');
    if (!who) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'SUPPORT_DISABLED' });
    const d = text(body(req)['decision']);
    if (d !== 'approved' && d !== 'rejected') return reply.code(400).send({ ok: false, code: 'INVALID' });
    try {
      return { ok: true, exception: await deps.service.decideException(human(who), idParam(req), d) };
    } catch (e) {
      return fail(reply, e);
    }
  });
}
