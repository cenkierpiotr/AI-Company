import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { CollectionsService } from './service.js';
import type { Actor } from './types.js';

export interface CollectionsIdentity extends Actor {
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface CollectionsRouteDeps {
  service: Pick<CollectionsService, 'listOverdue' | 'matchIncoming' | 'applyPayment' | 'scheduleDunning' | 'proposeSettlement' | 'decideSettlement'>;
  authenticate(req: FastifyRequest): Promise<CollectionsIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};

export function registerCollectionsRoutes(app: FastifyInstance, deps: CollectionsRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply, write: boolean): Promise<CollectionsIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role === 'compliance' || (write && who.role === 'viewer')) {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnień.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  app.get('/api/v1/collections/overdue', async (req, reply) => {
    if (!(await guard(req, reply, false))) return reply;
    const asOf = (req.query as { asOf?: string } | undefined)?.asOf;
    if (!asOf || Number.isNaN(Date.parse(asOf))) return reply.code(400).send({ ok: false, code: 'INVALID_AS_OF' });
    return { items: await deps.service.listOverdue(asOf) };
  });

  app.post('/api/v1/collections/dunning/:id', async (req, reply) => {
    if (!(await guard(req, reply, true))) return reply;
    const out = await deps.service.scheduleDunning((req.params as { id: string }).id, randomUUID());
    return 'error' in out ? send(reply, out.error) : out;
  });

  app.post('/api/v1/collections/settlements/:id/decision', async (req, reply) => {
    const who = await guard(req, reply, true);
    if (!who) return reply;
    const decision = (req.body as { decision?: unknown } | null | undefined)?.decision;
    if (decision !== 'approve' && decision !== 'reject') return reply.code(400).send({ ok: false, code: 'INVALID_DECISION' });
    // Tożsamość i rodzaj aktora pochodzą z uwierzytelnienia, nigdy z ciała żądania.
    const out = await deps.service.decideSettlement({ id: who.id, kind: who.kind }, (req.params as { id: string }).id, decision, randomUUID());
    return 'error' in out ? send(reply, out.error) : out;
  });
}
