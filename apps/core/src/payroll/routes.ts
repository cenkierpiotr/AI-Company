import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { PayrollError, type PayrollService } from './service.js';
import type { ContractKind } from './types.js';

export interface PayrollIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface PayrollRouteDeps {
  /** undefined = modul wylaczony (PAYROLL_ENABLED != 1). */
  service?: Pick<PayrollService, 'addEmployee' | 'changeBase' | 'deactivateEmployee' | 'recordTimesheet' | 'purgeExpired' | 'prepareRun' | 'requestRunApproval' | 'approveRun' | 'payoutDraft' | 'buildDra' | 'requestDraApproval' | 'approveDra'>;
  authenticate(req: FastifyRequest): Promise<PayrollIdentity | undefined>;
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

/** Trasy plac: dostep wylacznie rola admin/approver (dane osobowe); zatwierdzenia tylko jako czlowiek. Odpowiedzi nie trafiaja do ai-ceo. */
export function registerPayrollRoutes(app: FastifyInstance, deps: PayrollRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<PayrollIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin' && who.role !== 'approver') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do plac.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };
  const run = async (reply: FastifyReply, fn: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof PayrollError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  };
  const route = (method: 'get' | 'post', path: string, handler: (who: PayrollIdentity, req: FastifyRequest, svc: NonNullable<PayrollRouteDeps['service']>) => Promise<unknown>): void => {
    app[method](`/api/v1/payroll/${path}`, async (req, reply) => {
      const who = await guard(req, reply);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'PAYROLL_DISABLED' });
      const svc = deps.service;
      return run(reply, () => handler(who, req, svc));
    });
  };
  const human = (w: PayrollIdentity) => ({ kind: 'human' as const, id: w.id });
  const q = (req: FastifyRequest, k: string): string => String((req.query as Record<string, unknown> | undefined)?.[k] ?? '');

  route('post', 'employees', async (w, r, s) => ({ ok: true, ...(await s.addEmployee({ employeeRef: str(r.body, 'employeeRef') ?? '', contractKind: (str(r.body, 'contractKind') ?? '') as ContractKind, baseMinor: num(r.body, 'baseMinor') }, human(w))) }));
  route('post', 'employees/base', async (w, r, s) => ({ ok: true, employee: await s.changeBase(str(r.body, 'employeeRef') ?? '', num(r.body, 'baseMinor'), human(w)) }));
  route('post', 'employees/deactivate', async (w, r, s) => ({ ok: true, employee: await s.deactivateEmployee(str(r.body, 'employeeRef') ?? '', human(w)) }));
  route('post', 'timesheets', async (w, r, s) => ({
    ok: true,
    timesheet: await s.recordTimesheet({ employeeRef: str(r.body, 'employeeRef') ?? '', period: str(r.body, 'period') ?? '', hoursWorked: num(r.body, 'hoursWorked'), overtimeHours: Number.isNaN(num(r.body, 'overtimeHours')) ? 0 : num(r.body, 'overtimeHours'), absenceDays: Number.isNaN(num(r.body, 'absenceDays')) ? 0 : num(r.body, 'absenceDays') }, human(w)),
  }));
  route('post', 'retention/purge', async (w, _r, s) => ({ ok: true, purged: await s.purgeExpired(human(w)) }));
  route('post', 'runs', async (w, r, s) => ({ ok: true, ...(await s.prepareRun(str(r.body, 'period') ?? '', human(w))) }));
  route('post', 'runs/request-approval', async (w, r, s) => ({ ok: true, ...(await s.requestRunApproval(str(r.body, 'runId') ?? '', human(w))) }));
  route('post', 'runs/approve', async (w, r, s) => ({ ok: true, run: await s.approveRun(str(r.body, 'runId') ?? '', human(w)) }));
  route('get', 'runs/payout-draft', async (_w, r, s) => ({ ok: true, draft: await s.payoutDraft(q(r, 'runId')) }));
  route('post', 'dra', async (w, r, s) => ({ ok: true, ...(await s.buildDra(str(r.body, 'runId') ?? '', human(w))) }));
  route('post', 'dra/request-approval', async (w, r, s) => ({ ok: true, ...(await s.requestDraApproval(str(r.body, 'draId') ?? '', human(w))) }));
  route('post', 'dra/approve', async (w, r, s) => ({ ok: true, dra: await s.approveDra(str(r.body, 'draId') ?? '', human(w)) }));
}
