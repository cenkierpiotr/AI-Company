import { createError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendError, sendValidation } from '../http/reply.js';
import type { HandoverService } from './service.js';
import { REASON_CODES, type Actor, type Handover } from './types.js';

// M2-T09: trasy HTTP przekazania sprawy. Aktor = personId (people.id) + rola; decyzje autoryzuje serwis.

export interface HandoverRouteDeps {
  service: HandoverService;
  authenticate(req: FastifyRequest): Promise<Actor | undefined>;
}

const RequestBody = z
  .object({
    case_ref: z.string().min(1).max(128),
    to_person: z.string().uuid(),
    reason_code: z.enum(REASON_CODES),
    context: z
      .object({
        audit_entry_ids: z.array(z.string().uuid()).max(500).default([]),
        pii_refs: z.array(z.string().uuid()).max(100).default([]),
        reason_pii_ref: z.string().uuid().optional(),
        taint_sources: z.array(z.string().min(1).max(128)).max(50).default([]),
      })
      .strict()
      .default({ audit_entry_ids: [], pii_refs: [], taint_sources: [] }),
  })
  .strict();
const IdParam = z.object({ id: z.string().uuid() });
const CaseParam = z.object({ caseRef: z.string().min(1).max(128) });

const view = (h: Handover) => ({
  id: h.id, case_ref: h.caseRef, from_person: h.fromPerson, to_person: h.toPerson,
  reason_code: h.reasonCode, status: h.status, taint: h.taint, created_at: h.createdAt.toISOString(),
});

export function registerHandoverRoutes(app: FastifyInstance, deps: HandoverRouteDeps): void {
  const who = async (req: FastifyRequest, reply: FastifyReply, cid: string): Promise<Actor | undefined> => {
    const a = await deps.authenticate(req);
    if (!a) sendError(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    return a;
  };

  app.post('/api/v1/handovers', async (req, reply) => {
    const cid = randomUUID();
    const actor = await who(req, reply, cid);
    if (!actor) return reply;
    const p = RequestBody.safeParse(req.body);
    if (!p.success) return sendValidation(reply, cid, 'Niepoprawne dane przekazania sprawy.', p.error.issues);
    const c = p.data.context;
    const r = await deps.service.request({
      actor, caseRef: p.data.case_ref, toPerson: p.data.to_person, reasonCode: p.data.reason_code,
      context: {
        auditEntryIds: c.audit_entry_ids, piiRefs: c.pii_refs, taintSources: c.taint_sources,
        ...(c.reason_pii_ref ? { reasonPiiRef: c.reason_pii_ref } : {}),
      },
      correlationId: cid,
    });
    if (!r.ok) return sendError(reply, r.error);
    return reply.code(201).send(view(r.handover));
  });

  for (const op of ['accept', 'reject', 'cancel'] as const) {
    app.post(`/api/v1/handovers/:id/${op}`, async (req, reply) => {
      const cid = randomUUID();
      const actor = await who(req, reply, cid);
      if (!actor) return reply;
      const p = IdParam.safeParse(req.params);
      if (!p.success) return sendValidation(reply, cid, 'Niepoprawny identyfikator.', p.error.issues);
      const r = await deps.service[op]({ actor, handoverId: p.data.id, correlationId: cid });
      if (!r.ok) return sendError(reply, r.error);
      return reply.code(200).send({
        ...view(r.handover),
        ...('inheritsApproval' in r ? { inherits_approval: r.inheritsApproval } : {}),
      });
    });
  }

  app.get('/api/v1/cases/:caseRef/history', async (req, reply) => {
    const cid = randomUUID();
    const actor = await who(req, reply, cid);
    if (!actor) return reply;
    const p = CaseParam.safeParse(req.params);
    if (!p.success) return sendValidation(reply, cid, 'Niepoprawny caseRef.', p.error.issues);
    const r = await deps.service.viewHistory({ actor, caseRef: p.data.caseRef, correlationId: cid });
    if (!r.ok) return sendError(reply, r.error);
    return reply.code(200).send(r);
  });
}
