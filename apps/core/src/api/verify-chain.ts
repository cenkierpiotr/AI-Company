import { createError, toHttp } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuditPool } from '../audit/pool.js';
import { verifyChainReport } from '../audit/verify.js';
import type { Identity } from '../auth/tokens.js';

export interface VerifyChainRouteDeps {
  pool: AuditPool;
  authenticate(req: FastifyRequest): Promise<Identity | undefined>;
}

export function registerVerifyChainRoute(app: FastifyInstance, deps: VerifyChainRouteDeps): void {
  app.get('/api/v1/audit/verify-chain', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    const fail = (e: ReturnType<typeof createError>) => {
      const h = toHttp(e);
      return reply.code(h.status).headers(h.headers).send(h.body);
    };
    if (!who) return fail(createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    if (who.kind !== 'human' || who.role !== 'admin') {
      return fail(createError({ code: 'FORBIDDEN', message: 'Wymagana rola admin.', correlation_id: cid }));
    }
    const r = await verifyChainReport(deps.pool);
    return reply.code(200).send(
      r.ok ? { ok: true, length: r.length } : { ok: false, broken_at_seq: r.brokenAtSeq, reason: r.reason },
    );
  });
}
