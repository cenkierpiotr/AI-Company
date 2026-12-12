import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { SmallTeamApplyError, type SmallTeamService } from './service.js';
import { SmallTeamError, WIZARD_QUESTIONS, OFFICE_ROLES, getBossSupportPreset, recommendStaff } from './catalog.js';

export interface SmallTeamIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface SmallTeamRouteDeps {
  /** false = modul wylaczony (SMALL_TEAM_ENABLED != 1). */
  enabled: boolean;
  /** undefined = zastosowanie presetu niedostepne (np. AI HR wylaczony): POST /apply zwraca 409. */
  service?: Pick<SmallTeamService, 'apply'>;
  authenticate(req: FastifyRequest): Promise<SmallTeamIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};

/** Odczyt i rekomendacje nic nie zapisuja. POST /apply (tylko admin): polityki akceptacji (ADR-0025) i szkice zatrudnienia, bez wlaczania flag (ADR-0027). */
export function registerSmallTeamRoutes(app: FastifyInstance, deps: SmallTeamRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<SmallTeamIdentity | undefined> => {
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: randomUUID() }));
      return undefined;
    }
    if (!deps.enabled) {
      reply.code(409).send({ ok: false, code: 'SMALL_TEAM_DISABLED' });
      return undefined;
    }
    return who;
  };

  app.get('/api/v1/small-team/preset', async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    return { ok: true, preset: getBossSupportPreset(), roles: OFFICE_ROLES };
  });
  app.get('/api/v1/small-team/questions', async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    return { ok: true, questions: WIZARD_QUESTIONS.map(({ id, text }) => ({ id, text })) };
  });
  app.post('/api/v1/small-team/recommend', async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    try {
      const answers = (req.body as { answers?: unknown } | null | undefined)?.answers;
      return { ok: true, recommendation: recommendStaff(answers) };
    } catch (e) {
      if (e instanceof SmallTeamError) return reply.code(400).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  });

  const ApplyBody = z.strictObject({ answers: z.record(z.string(), z.boolean()).optional(), reason: z.string().trim().min(3).max(400).optional() });
  app.post('/api/v1/small-team/apply', async (req, reply) => {
    const who = await guard(req, reply);
    if (!who) return reply;
    if (who.role !== 'admin') return send(reply, createError({ code: 'FORBIDDEN', message: 'Zastosowanie presetu wymaga roli admin.', correlation_id: randomUUID() }));
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'SMALL_TEAM_APPLY_UNAVAILABLE', message: 'Wymaga włączonego modułu AI HR.' });
    const b = ApplyBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ ok: false, code: 'INVALID', issues: b.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    try {
      const r = await deps.service.apply({ ...(b.data.answers ? { answers: b.data.answers } : {}), reason: b.data.reason ?? 'zastosowanie presetu AI do wsparcia szefa' }, { id: who.id, role: 'admin' });
      return reply.code(r.replayed ? 200 : 201).send({ ok: true, replayed: r.replayed, application: r.application, roles: r.roles.map((x) => ({ code: x.code, label: x.label })), policies_applied: r.policiesApplied, flags_enabled: r.flagsEnabled, recommended_flags: r.recommendedFlags, note: 'Szkice zatrudnienia czekają na Twoją decyzję; flagi modułów nie zostały włączone.' });
    } catch (e) {
      if (e instanceof SmallTeamError) return reply.code(400).send({ ok: false, code: e.code, message: e.message });
      if (e instanceof SmallTeamApplyError) return reply.code(e.code === 'EMPTY' ? 422 : 500).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  });
}
