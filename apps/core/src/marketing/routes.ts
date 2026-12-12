import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { MarketingError, type MarketingService } from './service.js';
import { RESPONSE_KINDS, type ResponseKind } from './types.js';

export interface MarketingIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface MarketingRouteDeps {
  service: Pick<MarketingService, 'createCampaign' | 'selectAudience' | 'checkCompliance' | 'scheduleSend' | 'decideSend' | 'dispatch' | 'recordUnsubscribe' | 'recordResponse' | 'metrics'>;
  authenticate(req: FastifyRequest): Promise<MarketingIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};

const STATUS: Record<MarketingError['code'], number> = { NOT_FOUND: 404, FORBIDDEN_ACTOR: 403, BAD_STATE: 409, NOT_COMPLIANT: 409, NO_AUDIENCE: 409, NOT_APPROVED: 409, BAD_INPUT: 400 };
const isStr = (v: unknown, max = 300): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

export function registerMarketingRoutes(app: FastifyInstance, deps: MarketingRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply, write: boolean): Promise<MarketingIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (write ? who.role !== 'admin' && who.role !== 'approver' : who.role === 'compliance') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnień.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };
  const run = async <T>(reply: FastifyReply, fn: () => Promise<T>): Promise<T | FastifyReply> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof MarketingError) return reply.code(STATUS[e.code]).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  };
  const body = (req: FastifyRequest): Record<string, unknown> => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});
  const idOf = (req: FastifyRequest): string => (req.params as { id: string }).id;

  app.post('/api/v1/marketing/campaigns', async (req, reply) => {
    if (!(await guard(req, reply, true))) return reply;
    const b = body(req);
    if (!isStr(b['name'], 200) || !isStr(b['subject']) || !isStr(b['body'], 20000)) return reply.code(400).send({ ok: false, code: 'BAD_INPUT' });
    return run(reply, () => deps.service.createCampaign({ name: b['name'] as string, subject: b['subject'] as string, body: b['body'] as string }));
  });

  app.post('/api/v1/marketing/campaigns/:id/audience', async (req, reply) => {
    if (!(await guard(req, reply, true))) return reply;
    return run(reply, async () => ({ items: await deps.service.selectAudience(idOf(req)) }));
  });

  app.post('/api/v1/marketing/campaigns/:id/compliance', async (req, reply) => {
    if (!(await guard(req, reply, true))) return reply;
    return run(reply, () => deps.service.checkCompliance(idOf(req)));
  });

  app.post('/api/v1/marketing/campaigns/:id/schedule', async (req, reply) => {
    if (!(await guard(req, reply, true))) return reply;
    const sendAt = body(req)['sendAt'];
    if (!isStr(sendAt)) return reply.code(400).send({ ok: false, code: 'BAD_INPUT' });
    return run(reply, () => deps.service.scheduleSend(idOf(req), sendAt));
  });

  for (const decision of ['approve', 'reject'] as const) {
    app.post(`/api/v1/marketing/campaigns/:id/${decision}`, async (req, reply) => {
      const who = await guard(req, reply, true);
      if (!who) return reply;
      return run(reply, async () => ({ ok: true, campaign: await deps.service.decideSend(idOf(req), { kind: 'human', id: who.id }, decision === 'approve') }));
    });
  }

  app.post('/api/v1/marketing/campaigns/:id/dispatch', async (req, reply) => {
    if (!(await guard(req, reply, true))) return reply;
    return run(reply, () => deps.service.dispatch(idOf(req)));
  });

  app.post('/api/v1/marketing/campaigns/:id/responses', async (req, reply) => {
    if (!(await guard(req, reply, true))) return reply;
    const b = body(req);
    if (!isStr(b['contactId']) || !RESPONSE_KINDS.includes(b['kind'] as ResponseKind)) return reply.code(400).send({ ok: false, code: 'BAD_INPUT' });
    return run(reply, async () => ({ ok: true, recorded: await deps.service.recordResponse(idOf(req), b['contactId'] as string, b['kind'] as ResponseKind) }));
  });

  app.post('/api/v1/marketing/unsubscribe', async (req, reply) => {
    if (!(await guard(req, reply, true))) return reply;
    const contactId = body(req)['contactId'];
    if (!isStr(contactId)) return reply.code(400).send({ ok: false, code: 'BAD_INPUT' });
    return run(reply, async () => {
      await deps.service.recordUnsubscribe(contactId);
      return { ok: true };
    });
  });

  app.get('/api/v1/marketing/campaigns/:id/metrics', async (req, reply) => {
    if (!(await guard(req, reply, false))) return reply;
    return run(reply, () => deps.service.metrics(idOf(req)));
  });
}
