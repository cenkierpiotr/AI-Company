import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ErasureService } from './service.js';

export interface ErasureRouteDeps {
  service: ErasureService;
  authenticate(req: FastifyRequest): Promise<{ id: string; role: string } | undefined>;
}

const Body = z.strictObject({
  subject_ref: z.string().min(1).max(200),
  data_category: z.string().min(1).max(200),
  retention_class: z.string().min(1).max(100),
  retention_start: z.string().min(10).max(40),
  reason: z.string().min(1).max(500),
  partial: z.boolean().optional(),
});

function send(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

/**
 * Rejestr odmow art. 17 RODO (admin). POST /api/v1/erasure/evaluate: allowed=true gdy mozna kasowac,
 * inaczej 200 z allowed=false i wpisem w niezmiennym rejestrze. GET /api/v1/erasure/refusals?subject_ref=...
 */
export function registerErasureRoutes(app: FastifyInstance, deps: ErasureRouteDeps): void {
  const admin = async (req: FastifyRequest, reply: FastifyReply, cid: string): Promise<{ id: string } | undefined> => {
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Wymagana rola admin.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  app.post('/api/v1/erasure/evaluate', async (req, reply) => {
    const cid = randomUUID();
    const who = await admin(req, reply, cid);
    if (!who) return reply;
    const p = Body.safeParse(req.body);
    if (!p.success) return send(reply, createError({ code: 'VALIDATION_FAILED', message: 'Niepoprawne dane wniosku o usunięcie.', correlation_id: cid }));
    try {
      const out = await deps.service.evaluate({
        subjectRef: p.data.subject_ref,
        dataCategory: p.data.data_category,
        retentionClass: p.data.retention_class,
        retentionStartIso: p.data.retention_start,
        decidedBy: who.id,
        reason: p.data.reason,
        ...(p.data.partial !== undefined ? { partial: p.data.partial } : {}),
      });
      return reply.code(200).send(out.allowed ? { allowed: true } : { allowed: false, refusal: out.refusal });
    } catch (e) {
      return send(reply, createError({ code: 'VALIDATION_FAILED', message: e instanceof Error ? e.message : 'Błąd wniosku.', correlation_id: cid }));
    }
  });

  app.get('/api/v1/erasure/refusals', async (req, reply) => {
    const cid = randomUUID();
    const who = await admin(req, reply, cid);
    if (!who) return reply;
    const ref = (req.query as Record<string, unknown>)['subject_ref'];
    const refusals = typeof ref === 'string' && ref.length > 0 ? await deps.service.history(ref) : await deps.service.active();
    return reply.code(200).send({ refusals });
  });
}
