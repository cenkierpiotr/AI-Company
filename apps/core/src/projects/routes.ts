import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ProjectsError, type ProjectsService } from './service.js';
import type { BudgetCategory, Methodology, RejectionReason, ResourceKind, ResourceRole, WbsStatus } from './types.js';

export interface ProjectsIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

type Svc = Pick<
  ProjectsService,
  | 'createProject' | 'proposeCharter' | 'approveCharter' | 'requestGate' | 'decideGate' | 'addWbsItem' | 'setWbsStatus' | 'addMilestone'
  | 'addDependency' | 'computeSchedule' | 'addResource' | 'addAbsence' | 'proposeAssignment' | 'confirmAssignment' | 'loadReport' | 'eraseSubject'
  | 'setBudgetLine' | 'submitBudget' | 'approveBudget' | 'syncActuals' | 'budgetReport' | 'checkOverrun'
  | 'listProjects' | 'getProject' | 'listMilestones' | 'lifecycle'
  | 'prepareAcceptance' | 'signAcceptance' | 'rejectAcceptance' | 'draftInvoiceFromAcceptance'
>;

export interface ProjectsRouteDeps {
  /** undefined = modul wylaczony (PROJECTS_ENABLED != 1). */
  service?: Svc;
  authenticate(req: FastifyRequest): Promise<ProjectsIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};
const str = (b: unknown, k: string): string => {
  const v = (b as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === 'string' && v.length < 20_100 ? v : '';
};
const num = (b: unknown, k: string): number => {
  const v = (b as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === 'number' ? v : Number.NaN;
};
const status = (c: ProjectsError['code']): number => (c === 'NOT_FOUND' ? 404 : c === 'FORBIDDEN' ? 403 : c === 'CONFLICT' ? 409 : c === 'UNAVAILABLE' ? 503 : 400);

/** Trasy projects: zapisy tylko rola admin/approver; decyzje (karta, bramka, budzet, podpis) zawsze jako czlowiek. */
export function registerProjectsRoutes(app: FastifyInstance, deps: ProjectsRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<ProjectsIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin' && who.role !== 'approver') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do projektow.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  const post = (path: string, handler: (who: { kind: 'human'; id: string }, b: unknown, s: Svc) => Promise<unknown>): void => {
    app.post(`/api/v1/projects/${path}`, async (req, reply) => {
      const who = await guard(req, reply);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'PROJECTS_DISABLED' });
      try {
        return await handler({ kind: 'human', id: who.id }, req.body, deps.service);
      } catch (e) {
        if (e instanceof ProjectsError) return reply.code(status(e.code)).send({ ok: false, code: e.code, message: e.message });
        throw e;
      }
    });
  };

  const get = (path: string, handler: (req: FastifyRequest, s: Svc) => Promise<unknown>): void => {
    app.get(`/api/v1/projects/${path}`, async (req, reply) => {
      const who = await deps.authenticate(req);
      if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: randomUUID() }));
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'PROJECTS_DISABLED' });
      try {
        return await handler(req, deps.service);
      } catch (e) {
        if (e instanceof ProjectsError) return reply.code(status(e.code)).send({ ok: false, code: e.code, message: e.message });
        throw e;
      }
    });
  };
  const q = (req: FastifyRequest, k: string): string => {
    const v = (req.query as Record<string, unknown> | undefined)?.[k];
    return typeof v === 'string' ? v : '';
  };
  get('catalog', async (req, s) => ({ ok: true, projects: await s.listProjects(Number(q(req, 'limit')) || 100) }));
  get('lifecycle', async (req, s) => ({ ok: true, ...(await s.lifecycle(q(req, 'projectId'))) }));
  get('milestones', async (req, s) => ({ ok: true, milestones: await s.listMilestones(q(req, 'projectId')) }));

  post('create', async (a, b, s) => ({ ok: true, ...(await s.createProject({ code: str(b, 'code'), name: str(b, 'name'), methodology: str(b, 'methodology') as Methodology, startDate: str(b, 'startDate') }, a)) }));
  post('charter/propose', async (a, b, s) => ({ ok: true, ...(await s.proposeCharter(str(b, 'projectId'), a)) }));
  post('charter/approve', async (a, b, s) => ({ ok: true, project: await s.approveCharter(str(b, 'projectId'), a) }));
  post('gates/request', async (a, b, s) => ({ ok: true, ...(await s.requestGate(str(b, 'projectId'), a)) }));
  post('gates/decide', async (a, b, s) => ({ ok: true, project: await s.decideGate(str(b, 'projectId'), (b as { passed?: unknown } | null)?.passed === true, a) }));
  post('wbs', async (a, b, s) => ({ ok: true, ...(await s.addWbsItem({ projectId: str(b, 'projectId'), parentId: str(b, 'parentId') || null, code: str(b, 'code'), name: str(b, 'name'), phase: str(b, 'phase'), durationDays: num(b, 'durationDays') }, a)) }));
  post('wbs/status', async (a, b, s) => ({ ok: true, item: await s.setWbsStatus(str(b, 'wbsId'), str(b, 'status') as WbsStatus, a) }));
  post('milestones', async (a, b, s) => ({ ok: true, ...(await s.addMilestone({ projectId: str(b, 'projectId'), name: str(b, 'name'), phase: str(b, 'phase'), dueDate: str(b, 'dueDate'), billingMinor: Number.isNaN(num(b, 'billingMinor')) ? null : num(b, 'billingMinor') }, a)) }));
  post('dependencies', async (a, b, s) => ({ ok: true, ...(await s.addDependency(str(b, 'projectId'), str(b, 'predecessorId'), str(b, 'successorId'), Number.isNaN(num(b, 'lagDays')) ? 0 : num(b, 'lagDays'), a)) }));
  post('schedule', async (_a, b, s) => ({ ok: true, schedule: await s.computeSchedule(str(b, 'projectId')) }));
  post('resources', async (a, b, s) => ({ ok: true, ...(await s.addResource({ projectId: str(b, 'projectId'), kind: str(b, 'kind') as ResourceKind, refId: str(b, 'refId'), role: str(b, 'role') as ResourceRole, capacityPerDay: num(b, 'capacityPerDay') }, a)) }));
  post('absences', async (a, b, s) => ({ ok: true, ...(await s.addAbsence(str(b, 'resourceId'), str(b, 'fromDate'), str(b, 'toDate'), a)) }));
  post('assignments', async (a, b, s) => ({ ok: true, ...(await s.proposeAssignment({ taskId: str(b, 'taskId'), resourceId: str(b, 'resourceId'), loadPerDay: num(b, 'loadPerDay') }, a)) }));
  post('assignments/confirm', async (a, b, s) => ({ ok: true, assignment: await s.confirmAssignment(str(b, 'assignmentId'), a) }));
  post('load', async (_a, b, s) => ({ ok: true, days: await s.loadReport(str(b, 'projectId'), str(b, 'fromDate'), str(b, 'toDate')) }));
  post('erase', async (a, b, s) => ({ ok: true, ...(await s.eraseSubject(str(b, 'refId'), a)) }));
  post('budget/line', async (a, b, s) => {
    await s.setBudgetLine(str(b, 'projectId'), str(b, 'category') as BudgetCategory, num(b, 'plannedMinor'), a);
    return { ok: true };
  });
  post('budget/submit', async (a, b, s) => ({ ok: true, ...(await s.submitBudget(str(b, 'projectId'), a)) }));
  post('budget/approve', async (a, b, s) => {
    await s.approveBudget(str(b, 'projectId'), a);
    return { ok: true };
  });
  post('budget/sync', async (a, b, s) => {
    const r = await s.syncActuals(str(b, 'projectId'), a);
    return { ok: true, ...r, ...(await s.checkOverrun(str(b, 'projectId'), a)) };
  });
  post('budget/report', async (_a, b, s) => ({ ok: true, report: await s.budgetReport(str(b, 'projectId')) }));
  post('acceptances', async (a, b, s) => ({ ok: true, ...(await s.prepareAcceptance(str(b, 'milestoneId'), str(b, 'protocol'), a)) }));
  post('acceptances/sign', async (a, b, s) => ({ ok: true, acceptance: await s.signAcceptance(str(b, 'acceptanceId'), str(b, 'protocolSha256'), a) }));
  post('acceptances/reject', async (a, b, s) => ({ ok: true, acceptance: await s.rejectAcceptance(str(b, 'acceptanceId'), str(b, 'reason') as RejectionReason, a) }));
  post('acceptances/invoice', async (a, b, s) => ({ ok: true, ...(await s.draftInvoiceFromAcceptance(str(b, 'acceptanceId'), a)) }));
}
