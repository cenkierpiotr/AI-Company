import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ErpImportService } from './service.js';
import type { QuarantineStatus } from './store.js';

const QUARANTINE_STATUSES: readonly QuarantineStatus[] = ['quarantined', 'released', 'rejected', 'resolved'];

export interface ErpImportIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface ErpImportRouteDeps {
  /** undefined = tryb wylaczony (ERP_IMPORT_ENABLED != 1). */
  service?: Pick<ErpImportService, 'status' | 'recentRuns' | 'runOnce' | 'listQuarantine' | 'releaseQuarantined' | 'rejectQuarantined'>;
  authenticate(req: FastifyRequest): Promise<ErpImportIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};

export function registerErpImportRoutes(app: FastifyInstance, deps: ErpImportRouteDeps): void {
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

  app.get('/api/v1/p2p/erp-import/status', async (req, reply) => {
    if (!(await guard(req, reply, false))) return reply;
    if (!deps.service) return { enabled: false };
    return { enabled: true, ...(await deps.service.status()) };
  });

  app.get('/api/v1/p2p/erp-import/runs', async (req, reply) => {
    if (!(await guard(req, reply, false))) return reply;
    if (!deps.service) return { enabled: false, runs: [] };
    const raw = Number((req.query as { limit?: string } | undefined)?.limit ?? 20);
    const limit = Number.isInteger(raw) ? Math.min(100, Math.max(1, raw)) : 20;
    return { enabled: true, runs: await deps.service.recentRuns(limit) };
  });

  // A2: kwarantanna rekordow ERP (ADR-0022). Lista dla czytajacych, decyzje (zatwierdz = ponow probe, odrzuc) tylko admin.
  app.get('/api/v1/p2p/erp-import/quarantine', async (req, reply) => {
    if (!(await guard(req, reply, false))) return reply;
    if (!deps.service) return { enabled: false, items: [] };
    const q = req.query as { status?: string; limit?: string } | undefined;
    const status = QUARANTINE_STATUSES.find((s) => s === q?.status);
    const raw = Number(q?.limit ?? 50);
    const limit = Number.isInteger(raw) ? Math.min(200, Math.max(1, raw)) : 50;
    return { enabled: true, items: await deps.service.listQuarantine(status, limit) };
  });

  for (const action of ['release', 'reject'] as const) {
    app.post(`/api/v1/p2p/erp-import/quarantine/${action}`, async (req, reply) => {
      if (!(await guard(req, reply, true))) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'ERP_IMPORT_DISABLED' });
      const who = await deps.authenticate(req);
      const key = (req.body as { externalKey?: unknown } | null | undefined)?.externalKey;
      if (!who || typeof key !== 'string' || key.length === 0 || key.length > 300) return reply.code(400).send({ ok: false, code: 'INVALID_KEY' });
      const done = action === 'release' ? await deps.service.releaseQuarantined(key, who.id) : await deps.service.rejectQuarantined(key, who.id);
      if (!done) return reply.code(404).send({ ok: false, code: 'NOT_IN_QUARANTINE' });
      return { ok: true, externalKey: key, decision: action };
    });
  }

  // Reczne uruchomienie (poza oknem dziennym tez, ale tylko admin); nadal respektuje blokade rownoleglych uruchomien.
  app.post('/api/v1/p2p/erp-import/run', async (req, reply) => {
    if (!(await guard(req, reply, true))) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'ERP_IMPORT_DISABLED' });
    const out = await deps.service.runOnce();
    if (out.kind === 'skipped') return reply.code(409).send({ ok: false, code: 'ALREADY_RUNNING' });
    return { ok: out.run.status === 'ok', run: out.run };
  });
}
