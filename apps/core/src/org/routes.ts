import { createError, toHttp, type AuditSink } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AdminIdentity } from '../safety/routes.js';
import { OrgViolation, buildManagerTree, validateManagerChange, type OrgPerson } from './tree.js';

// M2-T01: endpointy admina modelu organizacyjnego. Tylko rola admin; osoby tylko po id (PII w pii_vault).

export interface OrgRepo {
  listPeople(): Promise<OrgPerson[]>;
  setManager(personId: string, managerId: string | null): Promise<void>;
}

export interface OrgRouteDeps {
  repo: OrgRepo;
  audit: AuditSink;
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
}

const ManagerSchema = z.object({ manager_id: z.string().uuid().nullable() }).strict();

function send(reply: FastifyReply, e: ReturnType<typeof createError>): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

export function registerOrgAdminRoutes(app: FastifyInstance, deps: OrgRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<AdminIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Struktura organizacyjna wymaga roli admin.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  app.get('/api/v1/org/tree', async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    return reply.code(200).send(buildManagerTree(await deps.repo.listPeople()));
  });

  app.put('/api/v1/org/people/:id/manager', async (req, reply) => {
    const who = await guard(req, reply);
    if (!who) return reply;
    const cid = randomUUID();
    const parsed = ManagerSchema.safeParse(req.body);
    if (!parsed.success) {
      return send(
        reply,
        createError({
          code: 'VALIDATION_FAILED',
          message: 'Niepoprawne dane przełożonego.',
          correlation_id: cid,
          field_errors: parsed.error.issues.map((i) => ({ field: i.path.join('.') || '(body)', message: i.message })),
        }),
      );
    }
    const id = (req.params as { id: string }).id;
    try {
      validateManagerChange(await deps.repo.listPeople(), id, parsed.data.manager_id);
    } catch (e) {
      if (e instanceof OrgViolation) {
        const notFound = e.code === 'UNKNOWN_PERSON';
        return send(
          reply,
          createError({ code: notFound ? 'NOT_FOUND' : 'CONFLICT', message: `${e.code}: ${e.message}`, correlation_id: cid }),
        );
      }
      throw e;
    }
    await deps.repo.setManager(id, parsed.data.manager_id);
    await deps.audit.append({
      actor: { kind: 'human', id: who.id },
      action: 'org.manager_set',
      meta: { person_id: id, manager_id: parsed.data.manager_id },
    });
    return reply.code(200).send({ person_id: id, manager_id: parsed.data.manager_id });
  });
}
