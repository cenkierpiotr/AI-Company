import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ChangeMgmtError, type ChangeMgmtService, type GroupInput } from './service.js';

export interface ChangeMgmtIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface ChangeMgmtRouteDeps {
  /** undefined = modul wylaczony (CHANGE_MGMT_ENABLED != 1). */
  service?: Pick<
    ChangeMgmtService,
    | 'proposeInitiative' | 'assessImpact' | 'approveInitiative' | 'markRolledOut' | 'closeInitiative' | 'impactSummary'
    | 'draftCommItem' | 'approveCommItem' | 'sendCommItem' | 'recordAdoption' | 'adoptionTrend' | 'listInitiatives' | 'getInitiative'
  >;
  authenticate(req: FastifyRequest): Promise<ChangeMgmtIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};
const str = (b: unknown, k: string): string => {
  const v = (b as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === 'string' && v.length < 4100 ? v : '';
};
const num = (b: unknown, k: string): number => Number((b as Record<string, unknown> | null | undefined)?.[k]);
const groupsOf = (b: unknown): GroupInput[] => {
  const v = (b as Record<string, unknown> | null | undefined)?.['groups'];
  return Array.isArray(v) ? v.map((g) => ({ groupName: str(g, 'groupName'), headcount: num(g, 'headcount'), impactLevel: str(g, 'impactLevel') as never, readiness: num(g, 'readiness') })) : [];
};

/** Trasy CHANGE-MGMT: wylacznie role admin/approver; decyzje zawsze jako czlowiek (ocene wplywu przygotowuje agent, nie HTTP). */
export function registerChangeMgmtRoutes(app: FastifyInstance, deps: ChangeMgmtRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<ChangeMgmtIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin' && who.role !== 'approver') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do zarzadzania zmiana.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };
  type Svc = NonNullable<ChangeMgmtRouteDeps['service']>;
  type Handler = (a: { kind: 'human'; id: string }, b: unknown, s: Svc) => Promise<unknown>;
  const wrap = (handler: Handler) => async (req: FastifyRequest, reply: FastifyReply) => {
    const who = await guard(req, reply);
    if (!who) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'CHANGE_MGMT_DISABLED' });
    try {
      return await handler({ kind: 'human', id: who.id }, req.method === 'GET' ? req.query : req.body, deps.service);
    } catch (e) {
      if (e instanceof ChangeMgmtError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  };
  const post = (path: string, handler: Handler): void => {
    app.post(`/api/v1/change-mgmt/${path}`, wrap(handler));
  };
  const get = (path: string, handler: Handler): void => {
    app.get(`/api/v1/change-mgmt/${path}`, wrap(handler));
  };

  post('initiatives', async (a, b, s) => ({ ok: true, ...(await s.proposeInitiative({ title: str(b, 'title'), description: str(b, 'description'), sponsorRef: str(b, 'sponsorRef'), goLiveOn: str(b, 'goLiveOn') }, a)) }));
  post('initiatives/assess', async (a, b, s) => ({ ok: true, ...(await s.assessImpact(str(b, 'initiativeId'), groupsOf(b), a)) }));
  post('initiatives/approve', async (a, b, s) => ({ ok: true, initiative: await s.approveInitiative(str(b, 'initiativeId'), a) }));
  post('initiatives/rollout', async (a, b, s) => ({ ok: true, initiative: await s.markRolledOut(str(b, 'initiativeId'), a) }));
  post('initiatives/close', async (a, b, s) => ({ ok: true, initiative: await s.closeInitiative(str(b, 'initiativeId'), a) }));
  post('comms', async (a, b, s) => ({ ok: true, ...(await s.draftCommItem(str(b, 'initiativeId'), { groupName: str(b, 'groupName'), message: str(b, 'message'), channel: str(b, 'channel') as never, dueOn: str(b, 'dueOn') }, a)) }));
  post('comms/approve', async (a, b, s) => ({ ok: true, item: await s.approveCommItem(str(b, 'itemId'), a) }));
  post('comms/send', async (a, b, s) => ({ ok: true, item: await s.sendCommItem(str(b, 'itemId'), a) }));
  post('adoption', async (a, b, s) => ({ ok: true, ...(await s.recordAdoption(str(b, 'initiativeId'), { groupName: str(b, 'groupName'), measuredOn: str(b, 'measuredOn'), adoptionPct: num(b, 'adoptionPct') }, a)) }));
  get('initiatives', async (_a, _b, s) => ({ ok: true, initiatives: await s.listInitiatives() }));
  get('summary', async (_a, b, s) => ({ ok: true, summary: await s.impactSummary(str(b, 'initiativeId')) }));
  get('adoption/trend', async (_a, b, s) => ({ ok: true, ...(await s.adoptionTrend(str(b, 'initiativeId'))) }));
}
