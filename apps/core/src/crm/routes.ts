import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { CrmError, type CrmService } from './service.js';
import { CONSENT_PURPOSES, type ConsentPurpose } from './types.js';

export interface CrmIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface CrmRouteDeps {
  service: Pick<CrmService, 'upsertCompany' | 'upsertContact' | 'recordConsent' | 'createDeal' | 'draftOffer' | 'decideOffer' | 'listContactsWithConsent' | 'eraseSubject'>;
  authenticate(req: FastifyRequest): Promise<CrmIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};

const STATUS: Record<CrmError['code'], number> = { NOT_FOUND: 404, FORBIDDEN_ACTOR: 403, BAD_STATE: 409, NO_CONSENT: 409, BAD_INPUT: 400 };
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 300;
const isPurpose = (v: unknown): v is ConsentPurpose => CONSENT_PURPOSES.includes(v as ConsentPurpose);

export function registerCrmRoutes(app: FastifyInstance, deps: CrmRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply, level: 'read' | 'write' | 'admin'): Promise<CrmIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    const ok = level === 'admin' ? who.role === 'admin' : level === 'write' ? who.role === 'admin' || who.role === 'approver' : who.role !== 'compliance';
    if (!ok) {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnień.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };
  const run = async <T>(reply: FastifyReply, fn: () => Promise<T>): Promise<T | FastifyReply> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof CrmError) return reply.code(STATUS[e.code]).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  };
  const body = (req: FastifyRequest): Record<string, unknown> => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});

  app.post('/api/v1/crm/companies', async (req, reply) => {
    if (!(await guard(req, reply, 'write'))) return reply;
    const b = body(req);
    if (!isStr(b['name'])) return reply.code(400).send({ ok: false, code: 'BAD_INPUT' });
    return run(reply, () => deps.service.upsertCompany({ name: b['name'] as string, ...(isStr(b['nip']) ? { nip: b['nip'] } : {}) }));
  });

  app.post('/api/v1/crm/contacts', async (req, reply) => {
    if (!(await guard(req, reply, 'write'))) return reply;
    const b = body(req);
    if (!isStr(b['companyId']) || !isStr(b['subjectId']) || !isStr(b['piiRef'])) return reply.code(400).send({ ok: false, code: 'BAD_INPUT' });
    return run(reply, () => deps.service.upsertContact({ companyId: b['companyId'] as string, subjectId: b['subjectId'] as string, piiRef: b['piiRef'] as string }));
  });

  app.post('/api/v1/crm/contacts/:id/consents', async (req, reply) => {
    const who = await guard(req, reply, 'write');
    if (!who) return reply;
    const b = body(req);
    if (!isPurpose(b['purpose']) || typeof b['granted'] !== 'boolean') return reply.code(400).send({ ok: false, code: 'BAD_INPUT' });
    const id = (req.params as { id: string }).id;
    return run(reply, async () => {
      await deps.service.recordConsent(id, b['purpose'] as ConsentPurpose, b['granted'] as boolean, undefined, { kind: 'human', id: who.id });
      return { ok: true };
    });
  });

  app.get('/api/v1/crm/contacts', async (req, reply) => {
    if (!(await guard(req, reply, 'read'))) return reply;
    const purpose = (req.query as { consent?: string } | undefined)?.consent;
    if (!isPurpose(purpose)) return reply.code(400).send({ ok: false, code: 'BAD_INPUT', message: 'Wymagany parametr consent=marketing|sales.' });
    return { items: await deps.service.listContactsWithConsent(purpose) };
  });

  app.post('/api/v1/crm/deals', async (req, reply) => {
    if (!(await guard(req, reply, 'write'))) return reply;
    const b = body(req);
    if (!isStr(b['companyId']) || !isStr(b['contactId']) || !isStr(b['idempotencyKey'])) return reply.code(400).send({ ok: false, code: 'BAD_INPUT' });
    return run(reply, () => deps.service.createDeal({ companyId: b['companyId'] as string, contactId: b['contactId'] as string, idempotencyKey: b['idempotencyKey'] as string }));
  });

  app.post('/api/v1/crm/deals/:id/offer-draft', async (req, reply) => {
    if (!(await guard(req, reply, 'write'))) return reply;
    return run(reply, () => deps.service.draftOffer((req.params as { id: string }).id));
  });

  for (const decision of ['approve', 'reject'] as const) {
    app.post(`/api/v1/crm/offers/:id/${decision}`, async (req, reply) => {
      const who = await guard(req, reply, 'write');
      if (!who) return reply;
      return run(reply, async () => ({ ok: true, offer: await deps.service.decideOffer((req.params as { id: string }).id, { kind: 'human', id: who.id }, decision === 'approve') }));
    });
  }

  app.post('/api/v1/crm/subjects/:id/erase', async (req, reply) => {
    if (!(await guard(req, reply, 'admin'))) return reply;
    return { ok: true, erased: await deps.service.eraseSubject((req.params as { id: string }).id) };
  });
}
