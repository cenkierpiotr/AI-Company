import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AdminIdentity } from '../safety/routes.js';
import type { AdminResult, ApprovalPolicyAdmin } from './approval-policy-admin.js';
import type { ApprovalPolicyStore } from './approval-policy-store.js';

export interface ApprovalRouteDeps {
  admin: ApprovalPolicyAdmin;
  store: ApprovalPolicyStore;
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
}

function send(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

const PutBody = z.strictObject({ policy: z.unknown(), reason: z.string(), expected_version: z.number().int().nonnegative().optional() });
const PresetBody = z.strictObject({ preset: z.string(), reason: z.string() });
const ConsentBody = z.strictObject({ category: z.string(), confirm: z.boolean(), text_version: z.string(), reason: z.string(), second_admin: z.string().uuid().nullable().default(null) });
const SimBody = z.strictObject({ category: z.string(), agent_id: z.string().uuid().optional(), amount_minor: z.number().int().nonnegative().optional() });
const RestoreBody = z.strictObject({ version: z.number().int().positive(), reason: z.string() });
const RevokeBody = z.strictObject({ category: z.string() });

// Trasy tylko dla roli admin; agent nie ma uwierzytelnienia ludzkiego, wiec nie ma sciezki zapisu.
export function registerApprovalPolicyRoutes(app: FastifyInstance, deps: ApprovalRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply, needAdmin: boolean): Promise<{ who: AdminIdentity; cid: string } | null> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) { send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid })); return null; }
    if (needAdmin && who.role !== 'admin') { send(reply, createError({ code: 'FORBIDDEN', message: 'Wymagana rola admin.', correlation_id: cid })); return null; }
    return { who, cid };
  };
  const bad = (reply: FastifyReply, cid: string, message: string): FastifyReply =>
    send(reply, createError({ code: 'VALIDATION_FAILED', message, correlation_id: cid }));
  const out = <T>(reply: FastifyReply, cid: string, r: AdminResult<T>): FastifyReply => {
    if (r.ok) return reply.code(200).send({ ok: true, ...(r.value as object) });
    const code = r.code === 'NOT_FOUND' ? 'NOT_FOUND' : r.code;
    return send(reply, createError({ code, message: r.message, correlation_id: cid }));
  };

  app.get('/admin/approval-policies', async (req, reply) => {
    const g = await guard(req, reply, false);
    if (!g) return reply;
    return reply.code(200).send(await deps.admin.overview());
  });

  app.put('/admin/approval-policies', async (req, reply) => {
    const g = await guard(req, reply, true);
    if (!g) return reply;
    const b = PutBody.safeParse(req.body);
    if (!b.success) return bad(reply, g.cid, 'Niepoprawne ciało żądania.');
    const r = await deps.admin.setPolicy({ id: g.who.id, role: 'admin' }, b.data.policy, b.data.reason, b.data.expected_version);
    return r.ok ? reply.code(200).send({ ok: true, policy: r.value }) : out(reply, g.cid, r);
  });

  app.post('/admin/approval-policies/preset', async (req, reply) => {
    const g = await guard(req, reply, true);
    if (!g) return reply;
    const b = PresetBody.safeParse(req.body);
    if (!b.success) return bad(reply, g.cid, 'Niepoprawne ciało żądania.');
    return out(reply, g.cid, await deps.admin.applyPreset({ id: g.who.id, role: 'admin' }, b.data.preset, b.data.reason));
  });

  app.post('/admin/approval-policies/consent', async (req, reply) => {
    const g = await guard(req, reply, true);
    if (!g) return reply;
    const b = ConsentBody.safeParse(req.body);
    if (!b.success) return bad(reply, g.cid, 'Niepoprawne ciało żądania.');
    return out(reply, g.cid, await deps.admin.grantConsent({ id: g.who.id, role: 'admin' }, b.data.category, b.data.confirm, b.data.text_version, b.data.second_admin, b.data.reason));
  });

  app.post('/admin/approval-policies/consent/revoke', async (req, reply) => {
    const g = await guard(req, reply, true);
    if (!g) return reply;
    const b = RevokeBody.safeParse(req.body);
    if (!b.success) return bad(reply, g.cid, 'Niepoprawne ciało żądania.');
    return out(reply, g.cid, await deps.admin.revokeConsent({ id: g.who.id, role: 'admin' }, b.data.category));
  });

  app.put('/admin/approval-limits', async (req, reply) => {
    const g = await guard(req, reply, true);
    if (!g) return reply;
    const r = await deps.admin.saveLimit({ id: g.who.id, role: 'admin' }, req.body);
    return r.ok ? reply.code(200).send({ ok: true, limit: r.value }) : out(reply, g.cid, r);
  });

  app.post('/admin/approval-policies/simulate', async (req, reply) => {
    const g = await guard(req, reply, false);
    if (!g) return reply;
    const b = SimBody.safeParse(req.body);
    if (!b.success) return bad(reply, g.cid, 'Niepoprawne ciało żądania.');
    return reply.code(200).send(await deps.admin.simulate(b.data));
  });

  app.get('/admin/approval-policies/:id/history', async (req, reply) => {
    const g = await guard(req, reply, false);
    if (!g) return reply;
    const id = (req.params as { id: string }).id;
    if (!z.string().uuid().safeParse(id).success) return bad(reply, g.cid, 'Niepoprawny identyfikator.');
    return reply.code(200).send({ history: await deps.admin.history(id) });
  });

  app.post('/admin/approval-policies/:id/restore', async (req, reply) => {
    const g = await guard(req, reply, true);
    if (!g) return reply;
    const id = (req.params as { id: string }).id;
    const b = RestoreBody.safeParse(req.body);
    if (!b.success || !z.string().uuid().safeParse(id).success) return bad(reply, g.cid, 'Niepoprawne żądanie.');
    const r = await deps.admin.restore({ id: g.who.id, role: 'admin' }, id, b.data.version, b.data.reason);
    return r.ok ? reply.code(200).send({ ok: true, policy: r.value }) : out(reply, g.cid, r);
  });

  app.get('/admin/approval-auto-actions', async (req, reply) => {
    const g = await guard(req, reply, false);
    if (!g) return reply;
    const rows = await deps.store.listAutoActions(100);
    return reply.code(200).send({ actions: rows.map((r) => ({ ...r, amountMinor: r.amountMinor === null ? null : r.amountMinor.toString() })) });
  });
}
