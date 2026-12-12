import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { KsefExportService } from './service.js';

export interface KsefExportIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface KsefExportRouteDeps {
  /** undefined = tryb wylaczony (KSEF_EXPORT_ENABLED != 1). */
  service?: Pick<KsefExportService, 'status' | 'recentRuns' | 'runOnce'>;
  authenticate(req: FastifyRequest): Promise<KsefExportIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};

export function registerKsefExportRoutes(app: FastifyInstance, deps: KsefExportRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply, admin: boolean): Promise<boolean> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return false;
    }
    if (admin ? who.role !== 'admin' : who.role === 'compliance') {
      send(reply, createError({ code: 'FORBIDDEN', message: admin ? 'Wymagana rola admin.' : 'Brak uprawnien.', correlation_id: cid }));
      return false;
    }
    return true;
  };

  app.get('/api/v1/p2p/ksef-export/status', async (req, reply) => {
    if (!(await guard(req, reply, false))) return reply;
    if (!deps.service) return { enabled: false };
    return { enabled: true, ...(await deps.service.status()) };
  });

  app.get('/api/v1/p2p/ksef-export/runs', async (req, reply) => {
    if (!(await guard(req, reply, false))) return reply;
    if (!deps.service) return { enabled: false, runs: [] };
    const raw = Number((req.query as { limit?: string } | undefined)?.limit ?? 20);
    const limit = Number.isInteger(raw) ? Math.min(100, Math.max(1, raw)) : 20;
    return { enabled: true, runs: await deps.service.recentRuns(limit) };
  });

  // Reczne uruchomienie (poza oknem dziennym tez, ale tylko admin); nadal respektuje blokade rownoleglych uruchomien.
  app.post('/api/v1/p2p/ksef-export/run', async (req, reply) => {
    if (!(await guard(req, reply, true))) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'KSEF_EXPORT_DISABLED' });
    const out = await deps.service.runOnce();
    if (out.kind === 'skipped') return reply.code(409).send({ ok: false, code: 'ALREADY_RUNNING' });
    return { ok: out.run.status === 'ok', run: out.run };
  });
}
