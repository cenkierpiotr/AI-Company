import { createError, toHttp } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AdminIdentity } from '../safety/routes.js';
import type { ItemRow, QueueRepo, QueueRow } from './repo.js';
import type { DeptQueueService } from './service.js';
import { PRIORITIES } from './sla.js';

// OIC-T06: API kolejek dzialowych. Odczyt: admin lub approver; zapis: tylko admin.

export interface QueueRouteDeps {
  service: DeptQueueService;
  repo: QueueRepo;
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
}

const Prio = z.enum(PRIORITIES);
const Minutes = z.number().int().positive().max(525_600);
const CreateSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    mailbox_id: z.string().uuid(),
    sla_minutes: z.object({ low: Minutes, normal: Minutes, high: Minutes, urgent: Minutes }).partial().strict().default({}),
  })
  .strict();
const ItemSchema = z
  .object({
    mailbox_id: z.string().uuid(),
    kind: z.string().trim().min(1).max(64).regex(/^[a-z0-9_.-]+$/),
    priority: Prio.default('normal'),
    task_id: z.string().uuid().nullable().optional(),
  })
  .strict();
const AssignSchema = z.object({ person_id: z.string().uuid().nullable() }).strict();

function send(reply: FastifyReply, e: ReturnType<typeof createError>): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}
const notFound = (reply: FastifyReply, what: string): FastifyReply =>
  send(reply, createError({ code: 'NOT_FOUND', message: what, correlation_id: randomUUID() }));
const conflict = (reply: FastifyReply, what: string): FastifyReply =>
  send(reply, createError({ code: 'CONFLICT', message: what, correlation_id: randomUUID() }));
function validation(reply: FastifyReply, issues: z.ZodIssue[]): FastifyReply {
  return send(
    reply,
    createError({
      code: 'VALIDATION_FAILED',
      message: 'Niepoprawne dane kolejki.',
      correlation_id: randomUUID(),
      field_errors: issues.map((i) => ({ field: i.path.join('.') || '(body)', message: i.message })),
    }),
  );
}

const queueView = (q: QueueRow) => ({ id: q.id, name: q.name, mailbox_id: q.mailboxId, archived: q.archived, sla_minutes: q.sla });
const itemView = (i: ItemRow) => ({
  id: i.id,
  queue_id: i.queueId,
  task_id: i.taskId,
  kind: i.kind,
  priority: i.priority,
  state: i.state,
  assignee_person_id: i.assigneePersonId,
  created_at: i.createdAt.toISOString(),
  due_at: i.dueAt.toISOString(),
  sla_breached_at: i.slaBreachedAt ? i.slaBreachedAt.toISOString() : null,
});

export function registerQueueRoutes(app: FastifyInstance, deps: QueueRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply, write: boolean): Promise<AdminIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    const ok = write ? who.role === 'admin' : who.role === 'admin' || who.role === 'approver';
    if (!ok) {
      send(reply, createError({ code: 'FORBIDDEN', message: write ? 'Zmiana kolejek wymaga roli admin.' : 'Brak dostepu do kolejek.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };
  const uuid = z.string().uuid();

  app.get('/api/v1/dept-queues', async (req, reply) => {
    if (!(await guard(req, reply, false))) return reply;
    return reply.code(200).send({ queues: (await deps.repo.listQueues()).map(queueView) });
  });

  app.post('/api/v1/dept-queues', async (req, reply) => {
    const who = await guard(req, reply, true);
    if (!who) return reply;
    const p = CreateSchema.safeParse(req.body);
    if (!p.success) return validation(reply, p.error.issues);
    const q = await deps.service.createQueue(who.id, { name: p.data.name, mailboxId: p.data.mailbox_id, sla: p.data.sla_minutes });
    if (q === 'mailbox_taken') return conflict(reply, 'Ta skrzynka ma juz aktywna kolejke.');
    return reply.code(201).send(queueView(q));
  });

  app.get('/api/v1/dept-queues/:id/items', async (req, reply) => {
    if (!(await guard(req, reply, false))) return reply;
    const id = (req.params as { id: string }).id;
    if (!uuid.safeParse(id).success || !(await deps.repo.getQueue(id))) return notFound(reply, 'Nie ma takiej kolejki.');
    const st = (req.query as { state?: string }).state;
    const state = st === 'open' || st === 'done' || st === 'cancelled' ? st : undefined;
    return reply.code(200).send({ items: (await deps.repo.listItems(id, state)).map(itemView) });
  });

  app.post('/api/v1/dept-queues/items', async (req, reply) => {
    const who = await guard(req, reply, true);
    if (!who) return reply;
    const p = ItemSchema.safeParse(req.body);
    if (!p.success) return validation(reply, p.error.issues);
    const r = await deps.service.enqueue(
      { kind: 'human', id: who.id },
      { mailboxId: p.data.mailbox_id, kind: p.data.kind, priority: p.data.priority, taskId: p.data.task_id ?? null },
    );
    if (r === 'no_queue_for_mailbox') return notFound(reply, 'Skrzynka nie ma aktywnej kolejki.');
    return reply.code(201).send(itemView(r));
  });

  app.get('/api/v1/dept-queues/items/:id', async (req, reply) => {
    if (!(await guard(req, reply, false))) return reply;
    const id = (req.params as { id: string }).id;
    const it = uuid.safeParse(id).success ? await deps.repo.getItem(id) : null;
    if (!it) return notFound(reply, 'Nie ma takiej pozycji.');
    const hist = await deps.repo.assignments(id);
    return reply.code(200).send({
      ...itemView(it),
      assignments: hist.map((a) => ({
        from_person: a.fromPerson,
        to_person: a.toPerson,
        changed_by: a.changedBy,
        changed_at: a.changedAt.toISOString(),
      })),
    });
  });

  app.post('/api/v1/dept-queues/items/:id/assign', async (req, reply) => {
    const who = await guard(req, reply, true);
    if (!who) return reply;
    const p = AssignSchema.safeParse(req.body);
    if (!p.success) return validation(reply, p.error.issues);
    const id = (req.params as { id: string }).id;
    if (!uuid.safeParse(id).success) return notFound(reply, 'Nie ma takiej pozycji.');
    const r = await deps.service.assign(who.id, id, p.data.person_id);
    if (r === 'unknown_item') return notFound(reply, 'Nie ma takiej pozycji.');
    if (r === 'unknown_person') return notFound(reply, 'Nie ma takiej osoby.');
    if (r === 'closed') return conflict(reply, 'Pozycja jest zamknieta.');
    const it = await deps.repo.getItem(id);
    return reply.code(200).send(itemView(it as ItemRow));
  });
}
