import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { BudgetingError, type BudgetingService } from './service.js';

export interface BudgetingIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface BudgetingRouteDeps {
  /** undefined = modul wylaczony (BUDGETING_ENABLED != 1). */
  service?: Pick<BudgetingService, 'createCostCenter' | 'createBudget' | 'setLines' | 'requestApproval' | 'approveBudget' | 'syncActuals' | 'variance' | 'forecast' | 'checkVariance' | 'controllingReport'>;
  authenticate(req: FastifyRequest): Promise<BudgetingIdentity | undefined>;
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

/** Trasy budzetowania: dostep wylacznie rola admin/approver; zatwierdzenie budzetu tylko jako czlowiek. */
export function registerBudgetingRoutes(app: FastifyInstance, deps: BudgetingRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<BudgetingIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin' && who.role !== 'approver') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do budzetowania.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  const run = async (reply: FastifyReply, fn: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof BudgetingError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  };

  const route = (method: 'get' | 'post', path: string, handler: (who: BudgetingIdentity, req: FastifyRequest, svc: NonNullable<BudgetingRouteDeps['service']>) => Promise<unknown>): void => {
    app[method](`/api/v1/budgeting/${path}`, async (req, reply) => {
      const who = await guard(req, reply);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'BUDGETING_DISABLED' });
      const svc = deps.service;
      return run(reply, () => handler(who, req, svc));
    });
  };

  const human = (w: BudgetingIdentity) => ({ kind: 'human' as const, id: w.id });
  const q = (req: FastifyRequest, k: string): string => String((req.query as Record<string, unknown> | undefined)?.[k] ?? '');

  route('post', 'cost-centers', async (w, r, s) => ({ ok: true, ...(await s.createCostCenter({ code: str(r.body, 'code') ?? '', name: str(r.body, 'name') ?? '' }, human(w))) }));
  route('post', 'budgets', async (w, r, s) => ({ ok: true, ...(await s.createBudget({ fiscalYear: num(r.body, 'fiscalYear'), costCenterId: str(r.body, 'costCenterId') ?? '' }, human(w))) }));
  route('post', 'budgets/lines', async (w, r, s) => {
    const raw = (r.body as { lines?: unknown } | null)?.lines;
    const lines = Array.isArray(raw) ? raw.map((x) => ({ month: Number((x as { month?: unknown }).month), planMinor: Number((x as { planMinor?: unknown }).planMinor) })) : [];
    return { ok: true, lines: await s.setLines(str(r.body, 'budgetId') ?? '', lines, human(w)) };
  });
  route('post', 'budgets/request-approval', async (w, r, s) => ({ ok: true, ...(await s.requestApproval(str(r.body, 'budgetId') ?? '', human(w))) }));
  route('post', 'budgets/approve', async (w, r, s) => ({ ok: true, budget: await s.approveBudget(str(r.body, 'budgetId') ?? '', human(w)) }));
  route('post', 'budgets/sync-actuals', async (w, r, s) => ({ ok: true, changed: await s.syncActuals(str(r.body, 'budgetId') ?? '', human(w)) }));
  route('post', 'budgets/forecast', async (w, r, s) => ({ ok: true, lines: await s.forecast(str(r.body, 'budgetId') ?? '', human(w)) }));
  route('post', 'budgets/check-variance', async (w, r, s) => ({ ok: true, alerts: await s.checkVariance(str(r.body, 'budgetId') ?? '', human(w)) }));
  route('get', 'variance', async (_w, r, s) => ({ ok: true, points: await s.variance(q(r, 'budgetId')) }));
  route('get', 'report', async (_w, r, s) => ({ ok: true, rows: await s.controllingReport(Number(q(r, 'fiscalYear'))) }));
}
