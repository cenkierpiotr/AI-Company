import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { InternalAuditError, type InternalAuditService } from './service.js';
import type { Severity } from './types.js';

export interface IaIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface InternalAuditRouteDeps {
  /** undefined = modul wylaczony (AUDIT_ENABLED != 1). */
  service?: Pick<
    InternalAuditService,
    'planAudit' | 'startAudit' | 'recordFinding' | 'addAction' | 'completeAction' | 'proposeCloseFinding' | 'closeFinding' | 'draftReport' | 'finalizeReport' | 'overdueActions' | 'openFindings' | 'plan' | 'report'
  >;
  authenticate(req: FastifyRequest): Promise<IaIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};
const str = (b: unknown, k: string): string | undefined => {
  const v = (b as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === 'string' && v.length > 0 && v.length < 600 ? v : undefined;
};

/** Trasy audytu wewnetrznego: zapis admin/approver, odczyt rowniez compliance/viewer. */
export function registerInternalAuditRoutes(app: FastifyInstance, deps: InternalAuditRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply, write: boolean): Promise<IaIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (write && who.role !== 'admin' && who.role !== 'approver') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do zapisu audytu wewnetrznego.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };
  const run = async (reply: FastifyReply, fn: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof InternalAuditError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  };
  type Svc = NonNullable<InternalAuditRouteDeps['service']>;
  const post = (path: string, handler: (who: IaIdentity, body: unknown, svc: Svc) => Promise<unknown>): void => {
    app.post(`/api/v1/internal-audit/${path}`, async (req, reply) => {
      const who = await guard(req, reply, true);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'INTERNAL_AUDIT_DISABLED' });
      const svc = deps.service;
      return run(reply, () => handler(who, req.body, svc));
    });
  };
  const get = (path: string, handler: (svc: Svc, req: FastifyRequest) => Promise<unknown>): void => {
    app.get(`/api/v1/internal-audit/${path}`, async (req, reply) => {
      const who = await guard(req, reply, false);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'INTERNAL_AUDIT_DISABLED' });
      const svc = deps.service;
      return run(reply, () => handler(svc, req));
    });
  };
  const human = (w: IaIdentity) => ({ kind: 'human' as const, id: w.id });

  post('audits', async (w, b, s) =>
    ({ ok: true, ...(await s.planAudit({ title: str(b, 'title') ?? '', scope: str(b, 'scope') ?? '', controlId: str(b, 'controlId') ?? null, auditorId: str(b, 'auditorId') ?? '', plannedFor: str(b, 'plannedFor') ?? '' }, human(w))) }),
  );
  post('start', async (w, b, s) => ({ ok: true, audit: await s.startAudit(str(b, 'auditId') ?? '', human(w)) }));
  post('findings', async (w, b, s) => ({ ok: true, ...(await s.recordFinding(str(b, 'auditId') ?? '', str(b, 'title') ?? '', (str(b, 'severity') ?? '') as Severity, human(w))) }));
  post('actions', async (w, b, s) => ({ ok: true, ...(await s.addAction(str(b, 'findingId') ?? '', str(b, 'description') ?? '', str(b, 'ownerId') ?? '', str(b, 'dueDate') ?? '', human(w))) }));
  post('actions/complete', async (w, b, s) => ({ ok: true, action: await s.completeAction(str(b, 'actionId') ?? '', human(w)) }));
  post('findings/propose-close', async (w, b, s) => ({ ok: true, ...(await s.proposeCloseFinding(str(b, 'findingId') ?? '', human(w))) }));
  post('findings/close', async (w, b, s) => ({ ok: true, finding: await s.closeFinding(str(b, 'findingId') ?? '', human(w)) }));
  post('report/draft', async (w, b, s) => ({ ok: true, ...(await s.draftReport(str(b, 'auditId') ?? '', human(w))) }));
  post('report/finalize', async (w, b, s) => ({ ok: true, report: await s.finalizeReport(str(b, 'auditId') ?? '', human(w)) }));
  get('plan', async (s) => ({ ok: true, audits: await s.plan() }));
  get('open-findings', async (s) => ({ ok: true, findings: await s.openFindings() }));
  get('overdue-actions', async (s) => ({ ok: true, actions: await s.overdueActions() }));
  get('report', async (s, req) => {
    const id = (req.query as Record<string, string | undefined>)['auditId'];
    if (!id) throw new InternalAuditError('INVALID', 'Wymagane auditId.');
    const r = await s.report(id);
    if (!r) throw new InternalAuditError('NOT_FOUND', 'Brak raportu.');
    return { ok: true, report: r };
  });
}
