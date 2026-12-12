import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { LegalService } from './service.js';
import type { Actor } from './types.js';

export interface LegalIdentity extends Actor {
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface LegalRouteDeps {
  service: Pick<LegalService, 'draftContract' | 'checkClauses' | 'requestSignature' | 'signContract'>;
  authenticate(req: FastifyRequest): Promise<LegalIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};

export function registerLegalRoutes(app: FastifyInstance, deps: LegalRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<LegalIdentity | undefined> => {
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: randomUUID() }));
      return undefined;
    }
    if (who.role === 'viewer' || who.role === 'compliance') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnień.', correlation_id: randomUUID() }));
      return undefined;
    }
    return who;
  };

  // Tożsamość i rodzaj aktora zawsze z uwierzytelnienia, nigdy z ciała żądania.
  app.post('/api/v1/legal/contracts', async (req, reply) => {
    const who = await guard(req, reply);
    if (!who) return reply;
    const b = req.body as { templateId?: unknown; vars?: unknown } | null | undefined;
    if (typeof b?.templateId !== 'string' || typeof b.vars !== 'object' || b.vars === null) return reply.code(400).send({ ok: false, code: 'INVALID_BODY' });
    const vars = Object.fromEntries(Object.entries(b.vars as Record<string, unknown>).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
    const out = await deps.service.draftContract({ id: who.id, kind: who.kind }, b.templateId, vars, randomUUID());
    return out.ok ? out : send(reply, out.error);
  });

  app.post('/api/v1/legal/contracts/:id/check', async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    const out = await deps.service.checkClauses((req.params as { id: string }).id, randomUUID());
    return out.ok ? out : send(reply, out.error);
  });

  app.post('/api/v1/legal/contracts/:id/request-signature', async (req, reply) => {
    const who = await guard(req, reply);
    if (!who) return reply;
    const out = await deps.service.requestSignature({ id: who.id, kind: who.kind }, (req.params as { id: string }).id, randomUUID());
    return out.ok ? out : send(reply, out.error);
  });

  app.post('/api/v1/legal/signatures/:id/sign', async (req, reply) => {
    const who = await guard(req, reply);
    if (!who) return reply;
    const out = await deps.service.signContract({ id: who.id, kind: who.kind }, (req.params as { id: string }).id, randomUUID());
    return out.ok ? out : send(reply, out.error);
  });
}
