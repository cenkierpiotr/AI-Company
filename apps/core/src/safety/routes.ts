import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CosignRequired, type KillSwitchService } from './kill-switch.js';

export interface AdminIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface KillSwitchRouteDeps {
  service: KillSwitchService;
  // Uwierzytelnienie dostarcza aplikacja (user_accounts.role); undefined = brak uwierzytelnienia.
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
}

const BodySchema = z
  .object({
    action: z.enum(['engage', 'disengage']),
    scope: z.enum(['global', 'agent', 'connector']),
    target_id: z.string().min(1).optional(),
    reason: z.string().min(1),
    approval_code: z.string().min(1).optional(),
  })
  .refine((b) => (b.scope === 'global') === (b.target_id === undefined), {
    message: 'target_id wymagany dla agent/connector i zabroniony dla global',
    path: ['target_id'],
  });

function send(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

export function registerKillSwitchRoute(app: FastifyInstance, deps: KillSwitchRouteDeps): void {
  // Dwie ścieżki: /admin/... (klienci serwisowi) i /api/v1/admin/... (UI, same-origin przez core).
  const handler = async (req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> => {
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
    const target = b.target_id === undefined ? { scope: b.scope } : { scope: b.scope, targetId: b.target_id };
    const actor = { kind: 'human' as const, id: who.id };
    try {
      if (b.action === 'engage') await deps.service.engage(target, actor, b.reason, b.approval_code);
      else await deps.service.disengage(target, actor, b.reason);
    } catch (e) {
      if (e instanceof CosignRequired) {
        return reply.code(202).send({ ok: false, pending: true, approval_code: e.code, message: 'Wymagane potwierdzenie drugiego admina (inny admin wysyła to samo żądanie z approval_code).' });
      }
      const msg = e instanceof Error ? e.message : 'błąd';
      if (msg === 'nieznany agent') return send(reply, createError({ code: 'NOT_FOUND', message: msg, correlation_id: cid }));
      if (msg.startsWith('engage agenta krytycznego') || msg.startsWith('niejednoznaczna')) {
        return send(reply, createError({ code: msg.startsWith('engage') ? 'FORBIDDEN' : 'CONFLICT', message: msg, correlation_id: cid }));
      }
      throw e;
    }
    return reply.code(200).send({ ok: true, action: b.action, scope: b.scope, target_id: b.target_id ?? null });
  };
  app.post('/admin/kill-switch', handler);
  app.post('/api/v1/admin/kill-switch', handler);
}
