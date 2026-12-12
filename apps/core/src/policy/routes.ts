import { createError, toHttp, type ActionableError, type AuditSink } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AdminIdentity } from '../safety/routes.js';
import { setPolicy, type PolicyWriter, type PromotionGate } from './admin-set.js';
import type { PolicyReader } from './store.js';

export interface PolicyAdminRouteDeps {
  reader: PolicyReader;
  writer: PolicyWriter;
  gate: PromotionGate;
  audit: AuditSink;
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
}

const level = z.number().int().min(1).max(4);
const BodySchema = z
  .object({
    scope: z.enum(['instance', 'agent']),
    target_id: z.string().uuid().optional(),
    effective_autonomy: level,
    max_autonomy: level.optional(),
    reason: z.string().min(1),
  })
  .strict()
  .refine((b) => (b.scope === 'agent') === (b.target_id !== undefined), {
    message: 'target_id wymagany dla agent i zabroniony dla instance',
    path: ['target_id'],
  });

function send(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

export function registerPolicyAdminRoute(app: FastifyInstance, deps: PolicyAdminRouteDeps): void {
  app.post('/admin/policies', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    if (who.role !== 'admin') {
      return send(reply, createError({ code: 'FORBIDDEN', message: 'Wymagana rola admin.', correlation_id: cid }));
    }
    const parsed = BodySchema.safeParse(req.body);
    if (!parsed.success) {
      return send(
        reply,
        createError({
          code: 'VALIDATION_FAILED',
          message: 'Niepoprawne ciało żądania.',
          correlation_id: cid,
          field_errors: parsed.error.issues.map((i) => ({ field: i.path.join('.') || 'body', message: i.message })),
        }),
      );
    }
    const b = parsed.data;
    const result = await setPolicy(deps, {
      actor: { id: who.id, role: 'admin' },
      scope: b.scope,
      targetId: b.target_id ?? null,
      effectiveAutonomy: b.effective_autonomy,
      ...(b.max_autonomy !== undefined ? { maxAutonomy: b.max_autonomy } : {}),
      reason: b.reason,
      correlationId: cid,
    });
    if (!result.ok) return send(reply, result.error);
    return reply.code(200).send({
      ok: true,
      scope: b.scope,
      target_id: b.target_id ?? null,
      effective_autonomy: result.row.effectiveAutonomy,
      max_autonomy: result.row.maxAutonomy,
      promoted: result.promoted,
    });
  });
}
