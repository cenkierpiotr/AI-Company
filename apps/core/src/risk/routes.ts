import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { RiskError, type RiskService } from './service.js';
import { RISK_LINK_KINDS, type RiskCategory, type RiskLinkKind, type RiskTreatment } from './types.js';

export interface RiskIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface RiskRouteDeps {
  /** undefined = modul wylaczony (RISK_ENABLED != 1). */
  service?: Pick<RiskService, 'registerRisk' | 'assess' | 'setAppetite' | 'proposeTreatment' | 'decideTreatment' | 'closeRisk' | 'heatMap' | 'appetiteBreaches' | 'linkRisk' | 'risksFor' | 'dpiaGaps'>;
  authenticate(req: FastifyRequest): Promise<RiskIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};
const str = (b: unknown, k: string): string | undefined => {
  const v = (b as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === 'string' && v.length > 0 && v.length < 400 ? v : undefined;
};
const num = (b: unknown, k: string): number => {
  const v = (b as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === 'number' ? v : Number.NaN;
};

/** Trasy ryzyk: zapis admin/approver, odczyt rowniez compliance/viewer. */
export function registerRiskRoutes(app: FastifyInstance, deps: RiskRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply, write: boolean): Promise<RiskIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    const ok = write ? who.role === 'admin' || who.role === 'approver' : true;
    if (!ok) {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do zapisu ryzyk.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };
  const run = async (reply: FastifyReply, fn: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof RiskError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  };
  type Svc = NonNullable<RiskRouteDeps['service']>;
  const post = (path: string, handler: (who: RiskIdentity, body: unknown, svc: Svc) => Promise<unknown>): void => {
    app.post(`/api/v1/risk/${path}`, async (req, reply) => {
      const who = await guard(req, reply, true);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'RISK_DISABLED' });
      const svc = deps.service;
      return run(reply, () => handler(who, req.body, svc));
    });
  };
  const get = (path: string, handler: (svc: Svc, req: FastifyRequest) => Promise<unknown>): void => {
    app.get(`/api/v1/risk/${path}`, async (req, reply) => {
      const who = await guard(req, reply, false);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'RISK_DISABLED' });
      const svc = deps.service;
      return run(reply, () => handler(svc, req));
    });
  };
  const human = (w: RiskIdentity) => ({ kind: 'human' as const, id: w.id });

  post('risks', async (w, b, s) => ({ ok: true, ...(await s.registerRisk({ title: str(b, 'title') ?? '', category: (str(b, 'category') ?? '') as RiskCategory, ownerId: str(b, 'ownerId') ?? '' }, human(w))) }));
  post('assess', async (w, b, s) => ({ ok: true, risk: await s.assess(str(b, 'riskId') ?? '', num(b, 'likelihood'), num(b, 'impact'), human(w)) }));
  post('appetite', async (w, b, s) => ({ ok: true, appetite: await s.setAppetite((str(b, 'category') ?? '') as RiskCategory, num(b, 'maxScore'), human(w)) }));
  post('treatment/propose', async (w, b, s) => ({ ok: true, ...(await s.proposeTreatment(str(b, 'riskId') ?? '', (str(b, 'treatment') ?? '') as RiskTreatment, human(w))) }));
  post('treatment/decide', async (w, b, s) => ({ ok: true, risk: await s.decideTreatment(str(b, 'riskId') ?? '', human(w)) }));
  post('close', async (w, b, s) => ({ ok: true, risk: await s.closeRisk(str(b, 'riskId') ?? '', human(w)) }));
  post('links', async (w, b, s) => ({ ok: true, ...(await s.linkRisk(str(b, 'riskId') ?? '', (str(b, 'kind') ?? '') as RiskLinkKind, str(b, 'refId') ?? '', human(w))) }));
  get('heatmap', async (s) => ({ ok: true, cells: await s.heatMap() }));
  get('breaches', async (s) => ({ ok: true, risks: await s.appetiteBreaches() }));
  get('dpia-gaps', async (s) => ({ ok: true, risks: await s.dpiaGaps() }));
  get('by-ref', async (s, req) => {
    const q = req.query as Record<string, string | undefined>;
    const kind = q['kind'] as RiskLinkKind | undefined;
    if (!kind || !RISK_LINK_KINDS.includes(kind) || !q['refId']) throw new RiskError('INVALID', 'Wymagane kind i refId.');
    return { ok: true, risks: await s.risksFor(kind, q['refId']) };
  });
}
