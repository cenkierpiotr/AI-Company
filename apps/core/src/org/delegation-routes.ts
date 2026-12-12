import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AdminIdentity } from '../safety/routes.js';
import type { Delegation, DelegationService } from './delegation.js';

// M2-T04: trasy admina zastepstw (tworzenie, odwolanie, lista). Tylko rola admin; osoby wylacznie po id.

export interface DelegationRouteDeps {
  service: Pick<DelegationService, 'create' | 'revoke' | 'listLive'>;
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
}

const CreateSchema = z
  .object({
    from_person_id: z.string().uuid(),
    to_person_id: z.string().uuid(),
    scope: z.string(),
    valid_from: z.string().datetime(),
    valid_to: z.string().datetime(),
    reason_code: z.string(),
  })
  .strict();

function send(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

export function toDelegationView(d: Delegation) {
  return {
    id: d.id,
    from_person_id: d.fromPersonId,
    to_person_id: d.toPersonId,
    scope: d.scope,
    valid_from: d.validFrom.toISOString(),
    valid_to: d.validTo.toISOString(),
    reason_code: d.reasonCode,
    created_by: d.createdBy,
    revoked_at: d.revokedAt ? d.revokedAt.toISOString() : null,
  };
}

export function registerDelegationAdminRoutes(app: FastifyInstance, deps: DelegationRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<AdminIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Zastepstwa wymagaja roli admin.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  app.get('/api/v1/org/delegations', async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    const rows = await deps.service.listLive();
    return reply.code(200).send({ delegations: rows.map(toDelegationView) });
  });

  app.post('/api/v1/org/delegations', async (req, reply) => {
    const who = await guard(req, reply);
    if (!who) return reply;
    const cid = randomUUID();
    const parsed = CreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return send(
        reply,
        createError({
          code: 'VALIDATION_FAILED',
          message: 'Niepoprawne dane delegacji.',
          correlation_id: cid,
          field_errors: parsed.error.issues.map((i) => ({ field: i.path.join('.') || '(body)', message: i.message })),
        }),
      );
    }
    const b = parsed.data;
    const res = await deps.service.create({
      fromPersonId: b.from_person_id,
      toPersonId: b.to_person_id,
      scope: b.scope as Delegation['scope'],
      validFrom: new Date(b.valid_from),
      validTo: new Date(b.valid_to),
      reasonCode: b.reason_code as Delegation['reasonCode'],
      createdBy: who.id,
    });
    if (!res.ok) return send(reply, res.error);
    return reply.code(201).send(toDelegationView(res.delegation));
  });

  app.delete('/api/v1/org/delegations/:id', async (req, reply) => {
    const who = await guard(req, reply);
    if (!who) return reply;
    const id = (req.params as { id: string }).id;
    if (!z.string().uuid().safeParse(id).success) {
      return send(reply, createError({ code: 'VALIDATION_FAILED', message: 'Niepoprawny identyfikator delegacji.', correlation_id: randomUUID() }));
    }
    const d = await deps.service.revoke(id, who.id);
    if (!d) {
      return send(reply, createError({ code: 'NOT_FOUND', message: 'Nie ma takiej aktywnej delegacji.', correlation_id: randomUUID() }));
    }
    return reply.code(200).send(toDelegationView(d));
  });
}
