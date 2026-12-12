import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AiHrError, type AiHrService } from './service.js';
import { proposeForAgent } from './propose.js';
import { PERSONA_TONES } from './persona-catalog.js';

export interface AiHrIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface AiHrRouteDeps {
  /** undefined = modul wylaczony (AI_HR_ENABLED != 1). */
  service?: Pick<AiHrService, 'searchPersonas' | 'getPersona' | 'submitInterview' | 'listDrafts' | 'getDraft' | 'requestHire' | 'hire'>;
  authenticate(req: FastifyRequest): Promise<AiHrIdentity | undefined>;
}

const STATUS: Record<AiHrError['code'], number> = { INVALID: 400, NOT_FOUND: 404, CONFLICT: 409, NOT_APPROVED: 403, STYLE_CONFLICT: 409, NO_PERSONA: 422 };

const Uuid = z.object({ id: z.string().uuid() });
const HireRequestBody = z.object({ teamId: z.string().uuid().optional() }).strict();
const HireBody = z.object({ approvalId: z.string().uuid() }).strict();
const Metrics = z
  .object({
    agentId: z.string().min(1).max(80),
    decisions: z.number().int().min(0),
    rejections: z.number().int().min(0),
    incidents: z.number().int().min(0),
    tokenCost: z.number().min(0),
  })
  .strict()
  .refine((m) => m.rejections <= m.decisions, { message: 'rejections > decisions' });
const SearchQuery = z.object({
  q: z.string().max(300).optional(),
  department: z.string().regex(/^[a-z]{2,24}$/).optional(),
  tone: z.enum(PERSONA_TONES).optional(),
  maxAutonomy: z.coerce.number().int().min(1).max(3).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

/**
 * Trasy AI HR (W8). Odczyt: admin/approver/compliance. Zmiany: admin/approver (czlowiek). Modul wylaczony = 409 AI_HR_DISABLED.
 * Zatrudnienie wymaga zatwierdzenia w inboxie (ADR-0014); audyt w serwisie.
 */
export function registerAiHrRoutes(app: FastifyInstance, deps: AiHrRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply, write: boolean): Promise<AiHrIdentity | undefined> => {
    const who = await deps.authenticate(req);
    if (!who) {
      void reply.code(401).send({ ok: false, code: 'UNAUTHENTICATED', correlation_id: randomUUID() });
      return undefined;
    }
    const allowed = write ? who.role === 'admin' || who.role === 'approver' : who.role !== 'viewer';
    if (!allowed) {
      void reply.code(403).send({ ok: false, code: 'FORBIDDEN', message: 'Brak uprawnień do AI HR.', correlation_id: randomUUID() });
      return undefined;
    }
    return who;
  };

  const run = async (reply: FastifyReply, fn: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof AiHrError) return reply.code(STATUS[e.code]).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  };

  const route = (method: 'get' | 'post', path: string, write: boolean, h: (who: AiHrIdentity, req: FastifyRequest, reply: FastifyReply, svc: NonNullable<AiHrRouteDeps['service']>) => Promise<unknown>): void => {
    app[method](`/api/v1/ai-hr/${path}`, async (req, reply) => {
      const who = await guard(req, reply, write);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'AI_HR_DISABLED' });
      const svc = deps.service;
      return run(reply, () => h(who, req, reply, svc));
    });
  };
  const bad = (reply: FastifyReply, issues: z.ZodIssue[]): FastifyReply => reply.code(400).send({ ok: false, code: 'INVALID', issues: issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  const human = (w: AiHrIdentity) => ({ kind: 'human' as const, id: w.id });

  route('get', 'personas', false, async (_w, req, reply, s) => {
    const q = SearchQuery.safeParse(req.query);
    if (!q.success) return bad(reply, q.error.issues);
    const d = q.data;
    const hits = s.searchPersonas({ ...(d.q ? { text: d.q } : {}), ...(d.department ? { department: d.department } : {}), ...(d.tone ? { tone: d.tone } : {}), ...(d.maxAutonomy ? { maxAutonomy: d.maxAutonomy } : {}), ...(d.limit ? { limit: d.limit } : {}) });
    return { ok: true, personas: hits.map((h) => ({ ...h.persona, score: h.score })) };
  });
  route('get', 'personas/:id', false, async (_w, req, reply, s) => {
    const id = (req.params as { id?: string }).id ?? '';
    const p = s.getPersona(id);
    return p ? { ok: true, persona: p } : reply.code(404).send({ ok: false, code: 'NOT_FOUND' });
  });
  route('post', 'interviews', true, async (w, req, reply, s) => {
    const r = await s.submitInterview(req.body, human(w));
    return reply.code(r.replayed ? 200 : 201).send({ ok: true, replayed: r.replayed, draft: r.draft });
  });
  route('get', 'role-drafts', false, async (_w, _req, _reply, s) => ({ ok: true, drafts: await s.listDrafts() }));
  route('get', 'role-drafts/:id', false, async (_w, req, reply, s) => {
    const p = Uuid.safeParse(req.params);
    if (!p.success) return bad(reply, p.error.issues);
    return { ok: true, draft: await s.getDraft(p.data.id) };
  });
  route('post', 'role-drafts/:id/request-hire', true, async (w, req, reply, s) => {
    const p = Uuid.safeParse(req.params);
    const b = HireRequestBody.safeParse(req.body ?? {});
    if (!p.success) return bad(reply, p.error.issues);
    if (!b.success) return bad(reply, b.error.issues);
    const r = await s.requestHire(p.data.id, b.data.teamId ? { teamId: b.data.teamId } : {}, human(w));
    return { ok: true, replayed: r.replayed, draft: r.draft };
  });
  route('post', 'role-drafts/:id/hire', true, async (w, req, reply, s) => {
    const p = Uuid.safeParse(req.params);
    const b = HireBody.safeParse(req.body);
    if (!p.success) return bad(reply, p.error.issues);
    if (!b.success) return bad(reply, b.error.issues);
    const r = await s.hire(p.data.id, { approvalId: b.data.approvalId }, human(w));
    return { ok: true, replayed: r.replayed, identityId: r.identityId, draft: r.draft };
  });
  // Istniejace propozycje zachowaj/obniz/wycofaj (propose.ts): szkic bez skutkow ubocznych.
  route('post', 'agent-proposals', true, async (_w, req, reply) => {
    const m = Metrics.safeParse(req.body);
    if (!m.success) return bad(reply, m.error.issues);
    return { ok: true, proposal: proposeForAgent(m.data) };
  });
}
