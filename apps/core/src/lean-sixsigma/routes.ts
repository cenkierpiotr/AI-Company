import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { LeanSixsigmaError, type LeanSixsigmaService } from './service.js';

export interface LeanSixsigmaIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface LeanSixsigmaRouteDeps {
  /** undefined = modul wylaczony (LEAN_SIXSIGMA_ENABLED != 1). */
  service?: Pick<
    LeanSixsigmaService,
    | 'createProject' | 'updateCharter' | 'addMetric' | 'setBaseline' | 'recordMeasurement' | 'metricReport' | 'addCause' | 'markRootCause' | 'paretoFor'
    | 'proposeAdvance' | 'decideGate' | 'addBenefit' | 'confirmBenefit' | 'publishResults'
  >;
  authenticate(req: FastifyRequest): Promise<LeanSixsigmaIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};
const field = (b: unknown, k: string): unknown => (b as Record<string, unknown> | null | undefined)?.[k];
const str = (b: unknown, k: string): string => {
  const v = field(b, k);
  return typeof v === 'string' && v.length < 4100 ? v : '';
};
const optStr = (b: unknown, k: string): string | undefined => {
  const v = str(b, k);
  return v === '' ? undefined : v;
};
const num = (b: unknown, k: string): number => Number(field(b, k));
const optNum = (b: unknown, k: string): number | null => {
  const v = field(b, k);
  return v === undefined || v === null ? null : Number(v);
};

/** Trasy lean-sixsigma: wylacznie role admin/approver; decyzje (bramki, korzysci) zawsze jako czlowiek. */
export function registerLeanSixsigmaRoutes(app: FastifyInstance, deps: LeanSixsigmaRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<LeanSixsigmaIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin' && who.role !== 'approver') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do lean-sixsigma.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };
  type S = NonNullable<LeanSixsigmaRouteDeps['service']>;
  const handle = (method: 'get' | 'post', path: string, handler: (a: { kind: 'human'; id: string }, b: unknown, s: S) => Promise<unknown>): void => {
    app[method](`/api/v1/lean-sixsigma/${path}`, async (req, reply) => {
      const who = await guard(req, reply);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'LEAN_SIXSIGMA_DISABLED' });
      try {
        return await handler({ kind: 'human', id: who.id }, method === 'get' ? req.query : req.body, deps.service);
      } catch (e) {
        if (e instanceof LeanSixsigmaError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
        throw e;
      }
    });
  };

  handle('post', 'projects', async (a, b, s) => ({ ok: true, ...(await s.createProject({ title: str(b, 'title'), problem: optStr(b, 'problem'), goal: optStr(b, 'goal'), sponsorRef: optStr(b, 'sponsorRef'), blackBeltRef: optStr(b, 'blackBeltRef') }, a)) }));
  handle('post', 'projects/charter', async (a, b, s) => ({ ok: true, project: await s.updateCharter(str(b, 'projectId'), { problem: optStr(b, 'problem'), goal: optStr(b, 'goal'), sponsorRef: optStr(b, 'sponsorRef'), blackBeltRef: optStr(b, 'blackBeltRef') }, a) }));
  handle('post', 'metrics', async (a, b, s) => ({ ok: true, ...(await s.addMetric({ projectId: str(b, 'projectId'), name: str(b, 'name'), unit: str(b, 'unit'), baseline: optNum(b, 'baseline'), target: optNum(b, 'target'), direction: str(b, 'direction') as never }, a)) }));
  handle('post', 'metrics/baseline', async (a, b, s) => ({ ok: true, metric: await s.setBaseline(str(b, 'metricId'), num(b, 'baseline'), a) }));
  handle('post', 'measurements', async (a, b, s) => ({ ok: true, ...(await s.recordMeasurement({ metricId: str(b, 'metricId'), stage: str(b, 'stage') as never, value: num(b, 'value'), measuredOn: str(b, 'measuredOn') }, a)) }));
  handle('get', 'report', async (_a, q, s) => ({ ok: true, metrics: await s.metricReport(str(q, 'projectId')), pareto: await s.paretoFor(str(q, 'projectId')) }));
  handle('post', 'causes', async (a, b, s) => ({ ok: true, ...(await s.addCause({ projectId: str(b, 'projectId'), kind: str(b, 'kind') as never, cause: str(b, 'cause'), frequency: optNum(b, 'frequency') ?? 0, whyLevel: optNum(b, 'whyLevel') ?? undefined }, a)) }));
  handle('post', 'causes/root', async (a, b, s) => ({ ok: true, cause: await s.markRootCause(str(b, 'causeId'), field(b, 'isRoot') === true, a) }));
  handle('post', 'gates/propose', async (a, b, s) => ({ ok: true, ...(await s.proposeAdvance(str(b, 'projectId'), a)) }));
  handle('post', 'gates/decide', async (a, b, s) => ({ ok: true, ...(await s.decideGate(str(b, 'gateId'), field(b, 'approve') === true, a)) }));
  handle('post', 'benefits', async (a, b, s) => ({ ok: true, ...(await s.addBenefit({ projectId: str(b, 'projectId'), description: str(b, 'description'), amountMinor: num(b, 'amountMinor') }, a)) }));
  handle('post', 'benefits/confirm', async (a, b, s) => ({ ok: true, benefit: await s.confirmBenefit(str(b, 'benefitId'), a) }));
  handle('post', 'results/publish', async (a, b, s) => ({ ok: true, project: await s.publishResults(str(b, 'projectId'), a) }));
}
