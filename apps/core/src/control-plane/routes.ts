import { createError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendError, sendValidation } from '../http/reply.js';
import type { ControlPlaneService } from './service.js';
import { ControlPlaneError, TASK_STATES, decodeCursor, encodeCursor, type Actor, type TaskState } from './types.js';

// W6: POST /api/v1/agents/manifests, POST /api/v1/agents, POST /api/v1/processes/instances, GET /api/v1/tasks,
// POST /api/v1/control-plane/proposals/:id/decision (decyzja czlowieka dla szkicow z MCP i wnioskow o aktywacje).
// Zapisy: wymagaja Idempotency-Key, roli admin/approver, wpisuja audyt. Odczyt zadan: kazda rola czlowieka.

export type ControlIdentity = { id: string; role: 'admin' | 'approver' | 'viewer' | 'compliance' };

export interface ControlPlaneRouteDeps {
  service: ControlPlaneService;
  authenticate(req: FastifyRequest): Promise<ControlIdentity | undefined>;
}

const IDEM = /^[A-Za-z0-9._:-]{8,128}$/;
const UUID = z.string().uuid();

const TaskQuery = z
  .object({
    status: z.enum(['pending', ...TASK_STATES]).optional(),
    agent_id: UUID.optional(),
    type: z.string().min(1).max(120).optional(),
    instance_id: UUID.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    cursor: z.string().min(1).max(300).optional(),
  })
  .strict();

const Decision = z.object({ decision: z.enum(['approve', 'reject']) }).strict();

export function registerControlPlaneRoutes(app: FastifyInstance, deps: ControlPlaneRouteDeps): void {
  const cidOf = (req: FastifyRequest): string => {
    const h = req.headers['x-correlation-id'];
    return typeof h === 'string' && UUID.safeParse(h).success ? h : randomUUID();
  };

  const fail = (reply: FastifyReply, e: unknown): FastifyReply => {
    if (e instanceof ControlPlaneError) return sendError(reply, e.error);
    throw e;
  };

  const auth = async (req: FastifyRequest, reply: FastifyReply, cid: string): Promise<Actor | undefined> => {
    void reply.header('x-correlation-id', cid);
    const who = await deps.authenticate(req);
    if (!who) {
      sendError(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    return { kind: 'human', id: who.id, role: who.role };
  };

  const idemKey = (req: FastifyRequest, reply: FastifyReply, cid: string): string | undefined => {
    const k = req.headers['idempotency-key'];
    if (typeof k === 'string' && IDEM.test(k)) return k;
    sendValidation(reply, cid, 'Naglowek Idempotency-Key jest wymagany (8-128 znakow: litery, cyfry, . _ : -).', [{ path: ['Idempotency-Key'], message: 'brak lub niepoprawny' }]);
    return undefined;
  };

  const write = async <T>(
    req: FastifyRequest,
    reply: FastifyReply,
    op: string,
    run: (actor: Actor, cid: string, key: string) => Promise<{ status: number; body: T }>,
  ): Promise<FastifyReply> => {
    const cid = cidOf(req);
    const actor = await auth(req, reply, cid);
    if (!actor) return reply;
    const key = idemKey(req, reply, cid);
    if (!key) return reply;
    try {
      const r = await deps.service.idempotent(actor, op, key, req.body ?? null, cid, () => run(actor, cid, key));
      if (r.replayed) void reply.header('idempotent-replayed', 'true');
      return reply.code(r.status).send(r.body);
    } catch (e) {
      return fail(reply, e);
    }
  };

  app.post('/api/v1/agents/manifests', (req, reply) =>
    write(req, reply, 'manifest', async (actor, cid) => {
      const m = await deps.service.registerManifest(actor, req.body, cid);
      return { status: m.created ? 201 : 200, body: { id: m.id, name: m.name, version: m.version, hash: m.hash, max_autonomy: m.maxAutonomy, created: m.created } };
    }),
  );

  app.post('/api/v1/agents', (req, reply) =>
    write(req, reply, 'agent', async (actor, cid) => {
      const r = await deps.service.createAgent(actor, req.body, cid);
      return {
        status: 201,
        body: {
          id: r.agent.id,
          manifest: { name: r.agent.manifestName, version: r.agent.manifestVersion },
          job_title: r.agent.jobTitle,
          department: r.agent.department,
          status: r.agent.status,
          active: false,
          ...(r.proposalId ? { approval_proposal_id: r.proposalId } : {}),
        },
      };
    }),
  );

  app.post('/api/v1/processes/instances', (req, reply) =>
    write(req, reply, 'instance', async (actor, cid, key) => {
      const r = await deps.service.startInstance(actor, req.body, key, cid);
      return { status: r.status === 'created' ? 201 : 200, body: r };
    }),
  );

  app.get('/api/v1/tasks', async (req, reply) => {
    const cid = cidOf(req);
    if (!(await auth(req, reply, cid))) return reply;
    const q = TaskQuery.safeParse(req.query);
    if (!q.success) return sendValidation(reply, cid, 'Niepoprawne parametry listy zadan.', q.error.issues);
    const cursor = q.data.cursor === undefined ? undefined : decodeCursor(q.data.cursor);
    if (q.data.cursor !== undefined && !cursor) return sendValidation(reply, cid, 'Niepoprawny kursor.', [{ path: ['cursor'], message: 'nieprawidlowy' }]);
    const state: TaskState | undefined = q.data.status === undefined ? undefined : q.data.status === 'pending' ? 'queued' : q.data.status;
    const r = await deps.service.listTasks({
      ...(state ? { state } : {}),
      ...(q.data.agent_id ? { agentId: q.data.agent_id } : {}),
      ...(q.data.type ? { type: q.data.type } : {}),
      ...(q.data.instance_id ? { instanceId: q.data.instance_id } : {}),
      limit: q.data.limit,
      ...(cursor ? { cursor } : {}),
    });
    return reply.code(200).send({ items: r.items, next_cursor: r.next ? encodeCursor(r.next) : null });
  });

  app.post('/api/v1/control-plane/proposals/:id/decision', async (req, reply) => {
    const cid = cidOf(req);
    const actor = await auth(req, reply, cid);
    if (!actor) return reply;
    const id = UUID.safeParse((req.params as { id?: string }).id);
    if (!id.success) return sendValidation(reply, cid, 'Niepoprawny identyfikator wniosku.', id.error.issues);
    const b = Decision.safeParse(req.body);
    if (!b.success) return sendValidation(reply, cid, 'Niepoprawna decyzja.', b.error.issues);
    try {
      const r = await deps.service.decide(actor, id.data, b.data.decision, cid);
      return reply.code(200).send({ id: r.id, kind: r.kind, status: r.status, decided_by: r.decidedBy });
    } catch (e) {
      return fail(reply, e);
    }
  });
}
