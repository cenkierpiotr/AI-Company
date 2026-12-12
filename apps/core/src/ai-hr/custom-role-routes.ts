import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AiHrIdentity } from './routes.js';
import { CustomRoleError, type CustomRoleService } from './custom-role-service.js';

export interface CustomRoleRouteDeps {
  /** undefined = funkcja wylaczona (AI_HR_CUSTOM_ROLE_ENABLED != 1). */
  service?: Pick<CustomRoleService, 'createDraft' | 'list' | 'get' | 'approve' | 'reject'>;
  authenticate(req: FastifyRequest): Promise<AiHrIdentity | undefined>;
}

const STATUS: Record<CustomRoleError['code'], number> = { INVALID: 400, PII_DETECTED: 422, NOT_FOUND: 404, CONFLICT: 409 };
const Uuid = z.object({ id: z.string().uuid() });
const RejectBody = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

/**
 * Trasy "zatrudnienia wlasnej roli" (ADR-0026). Odczyt: admin/approver/compliance. Tworzenie projektu: admin/approver.
 * Akceptacja i odrzucenie: wylacznie admin (czlowiek). Funkcja wylaczona = 409 CUSTOM_ROLE_DISABLED.
 */
export function registerCustomRoleRoutes(app: FastifyInstance, deps: CustomRoleRouteDeps): void {
  const route = (method: 'get' | 'post', path: string, level: 'read' | 'write' | 'admin', h: (who: AiHrIdentity, req: FastifyRequest, reply: FastifyReply, svc: NonNullable<CustomRoleRouteDeps['service']>) => Promise<unknown>): void => {
    app[method](`/api/v1/ai-hr/custom-roles${path}`, async (req, reply) => {
      const who = await deps.authenticate(req);
      if (!who) return reply.code(401).send({ ok: false, code: 'UNAUTHENTICATED', correlation_id: randomUUID() });
      const allowed = level === 'read' ? who.role !== 'viewer' : level === 'write' ? who.role === 'admin' || who.role === 'approver' : who.role === 'admin';
      if (!allowed) return reply.code(403).send({ ok: false, code: 'FORBIDDEN', message: 'Brak uprawnień do własnych ról AI.', correlation_id: randomUUID() });
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'CUSTOM_ROLE_DISABLED' });
      try {
        return await h(who, req, reply, deps.service);
      } catch (e) {
        if (e instanceof CustomRoleError) return reply.code(STATUS[e.code]).send({ ok: false, code: e.code, message: e.message, ...(e.kinds.length ? { kinds: e.kinds } : {}) });
        throw e;
      }
    });
  };
  const bad = (reply: FastifyReply, issues: z.ZodIssue[]): FastifyReply => reply.code(400).send({ ok: false, code: 'INVALID', issues: issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  const human = (w: AiHrIdentity) => ({ kind: 'human' as const, id: w.id });

  route('post', '', 'write', async (w, req, reply, s) => {
    const r = await s.createDraft(req.body, human(w));
    return reply.code(r.replayed ? 200 : 201).send({ ok: true, replayed: r.replayed, draft: r.draft });
  });
  route('get', '', 'read', async (_w, _req, _reply, s) => ({ ok: true, drafts: await s.list() }));
  route('get', '/:id', 'read', async (_w, req, reply, s) => {
    const p = Uuid.safeParse(req.params);
    if (!p.success) return bad(reply, p.error.issues);
    return { ok: true, draft: await s.get(p.data.id) };
  });
  route('post', '/:id/approve', 'admin', async (w, req, reply, s) => {
    const p = Uuid.safeParse(req.params);
    if (!p.success) return bad(reply, p.error.issues);
    const r = await s.approve(p.data.id, human(w));
    return { ok: true, replayed: r.replayed, draft: r.draft };
  });
  route('post', '/:id/reject', 'admin', async (w, req, reply, s) => {
    const p = Uuid.safeParse(req.params);
    const b = RejectBody.safeParse(req.body);
    if (!p.success) return bad(reply, p.error.issues);
    if (!b.success) return bad(reply, b.error.issues);
    const r = await s.reject(p.data.id, b.data.reason, human(w));
    return { ok: true, replayed: r.replayed, draft: r.draft };
  });
}
