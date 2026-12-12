import { randomUUID } from 'node:crypto';
import { GOLDEN_CHANGE_STATUSES, createError, toHttp, type GoldenChangeProposal } from '@acos/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { GoldenChangeError, type GoldenChangeService } from './service.js';

// OIC-T12: trasy przepływu zmiany złotej reguły. Kolejka propozycji pełni rolę skrzynki decyzji dla approver/compliance.
export interface GoldenChangeIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface GoldenChangeRouteDeps {
  service: GoldenChangeService;
  authenticate(req: FastifyRequest): Promise<GoldenChangeIdentity | undefined>;
  // Tożsamość agenta (np. token usługi agenta); brak = tylko propozycje człowieka.
  authenticateAgent?(req: FastifyRequest): Promise<{ id: string } | undefined>;
}

const DecisionBody = z.strictObject({
  decision: z.enum(['approve', 'reject']),
  review_due_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  note: z.string().max(500).optional(),
});

const Query = z.object({ status: z.enum(GOLDEN_CHANGE_STATUSES).optional() });

function dto(p: GoldenChangeProposal) {
  return {
    id: p.id,
    rule_id: p.ruleId,
    base_version: p.baseVersion,
    proposed_by: p.proposedBy,
    patch: p.patch,
    reason: p.reason,
    status: p.status,
    created_at: p.createdAt,
    decided_by: p.decidedBy ?? null,
    decided_at: p.decidedAt ?? null,
    decision_note: p.decisionNote ?? null,
    new_version: p.newVersion ?? null,
  };
}

function fail(reply: FastifyReply, cid: string, e: unknown): FastifyReply {
  if (e instanceof GoldenChangeError) {
    const h = toHttp(createError({ code: e.code, message: e.message, correlation_id: cid }));
    return reply.code(h.status).headers(h.headers).send({ ...h.body, ...(e.reason ? { reason: e.reason } : {}) });
  }
  throw e;
}

function deny(reply: FastifyReply, cid: string, code: 'UNAUTHENTICATED' | 'FORBIDDEN' | 'VALIDATION_FAILED' | 'NOT_FOUND', message: string): FastifyReply {
  const h = toHttp(createError({ code, message, correlation_id: cid }));
  return reply.code(h.status).headers(h.headers).send(h.body);
}

export function registerGoldenChangeRoutes(app: FastifyInstance, deps: GoldenChangeRouteDeps): void {
  const canSee = (role: GoldenChangeIdentity['role']): boolean => role === 'admin' || role === 'approver' || role === 'compliance';

  app.post('/api/v1/golden-changes', async (req, reply) => {
    const cid = randomUUID();
    const agent = deps.authenticateAgent ? await deps.authenticateAgent(req) : undefined;
    const human = agent ? undefined : await deps.authenticate(req);
    if (!agent && !human) return deny(reply, cid, 'UNAUTHENTICATED', 'Brak uwierzytelnienia.');
    if (human && human.role === 'viewer') return deny(reply, cid, 'FORBIDDEN', 'Rola viewer nie składa propozycji.');
    const idemHeader = req.headers['idempotency-key'];
    const idem = typeof idemHeader === 'string' && idemHeader.length >= 8 && idemHeader.length <= 128 ? idemHeader : undefined;
    try {
      const who = agent ? { kind: 'agent' as const, id: agent.id } : { kind: 'human' as const, id: human!.id };
      const { proposal, created } = await deps.service.propose(who, req.body, idem);
      return reply.code(created ? 201 : 200).send(dto(proposal));
    } catch (e) {
      return fail(reply, cid, e);
    }
  });

  app.get('/api/v1/golden-changes', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) return deny(reply, cid, 'UNAUTHENTICATED', 'Brak uwierzytelnienia.');
    if (!canSee(who.role)) return deny(reply, cid, 'FORBIDDEN', 'Wymagana rola approver, compliance lub admin.');
    const q = Query.safeParse(req.query);
    if (!q.success) return deny(reply, cid, 'VALIDATION_FAILED', 'Niepoprawne parametry zapytania.');
    const items = await deps.service.list(q.data.status);
    return reply.send({ items: items.map(dto) });
  });

  app.get('/api/v1/golden-changes/:id', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) return deny(reply, cid, 'UNAUTHENTICATED', 'Brak uwierzytelnienia.');
    if (!canSee(who.role)) return deny(reply, cid, 'FORBIDDEN', 'Wymagana rola approver, compliance lub admin.');
    const id = z.uuid().safeParse((req.params as { id: string }).id);
    if (!id.success) return deny(reply, cid, 'VALIDATION_FAILED', 'Niepoprawny identyfikator.');
    const p = await deps.service.get(id.data);
    return p ? reply.send(dto(p)) : deny(reply, cid, 'NOT_FOUND', 'Nie ma takiej propozycji zmiany.');
  });

  app.post('/api/v1/golden-changes/:id/decision', async (req, reply) => {
    const cid = randomUUID();
    // Decyzja wyłącznie przez uwierzytelnionego człowieka; token agenta nie ma tu żadnej ścieżki.
    const who = await deps.authenticate(req);
    if (!who) return deny(reply, cid, 'UNAUTHENTICATED', 'Brak uwierzytelnienia.');
    const id = z.uuid().safeParse((req.params as { id: string }).id);
    if (!id.success) return deny(reply, cid, 'VALIDATION_FAILED', 'Niepoprawny identyfikator.');
    const body = DecisionBody.safeParse(req.body);
    if (!body.success) return deny(reply, cid, 'VALIDATION_FAILED', body.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
    try {
      const out = await deps.service.decide({ kind: 'human', id: who.id, role: who.role }, id.data, {
        decision: body.data.decision,
        ...(body.data.review_due_at ? { reviewDueAt: body.data.review_due_at } : {}),
        ...(body.data.note ? { note: body.data.note } : {}),
      });
      return reply.send(dto(out));
    } catch (e) {
      return fail(reply, cid, e);
    }
  });
}
