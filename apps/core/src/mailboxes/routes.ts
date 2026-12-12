import { createError, toHttp } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AdminIdentity } from '../safety/routes.js';
import type { MailboxRow } from './model.js';
import type { MailboxService } from './service.js';
import type { MailboxStore } from './store.js';

// OIC-T05: API skrzynek. Odczyt: admin/approver; zapis (tworzenie, archiwizacja, przypisanie): admin.
export interface MailboxRouteDeps {
  service: MailboxService;
  store: MailboxStore;
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
}

const CreateSchema = z
  .object({
    code: z.string(),
    name: z.string(),
    kind: z.enum(['group', 'functional']),
    position_id: z.string().uuid().nullable().optional(),
  })
  .strict();
const MemberSchema = z.object({ person_id: z.string().uuid(), access: z.enum(['read', 'write', 'manage']).default('read') }).strict();
const uuid = z.string().uuid();

function send(reply: FastifyReply, e: ReturnType<typeof createError>): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

const view = async (mb: MailboxRow, deps: MailboxRouteDeps) => ({
  id: mb.id,
  code: mb.code,
  name: mb.name,
  kind: mb.kind,
  position_id: mb.positionId,
  status: mb.status,
  members: (await deps.store.members(mb.id)).map((m) => ({ person_id: m.personId, kind: m.kind, access: m.access })),
});

export function registerMailboxRoutes(app: FastifyInstance, deps: MailboxRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply, write: boolean): Promise<AdminIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (!(write ? who.role === 'admin' : who.role === 'admin' || who.role === 'approver')) {
      send(reply, createError({ code: 'FORBIDDEN', message: write ? 'Zmiana skrzynek wymaga roli admin.' : 'Brak dostepu do skrzynek.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };
  const notFound = (reply: FastifyReply, m: string): FastifyReply => send(reply, createError({ code: 'NOT_FOUND', message: m, correlation_id: randomUUID() }));
  const invalid = (reply: FastifyReply, issues: z.ZodIssue[]): FastifyReply =>
    send(
      reply,
      createError({
        code: 'VALIDATION_FAILED',
        message: 'Niepoprawne dane skrzynki.',
        correlation_id: randomUUID(),
        field_errors: issues.map((i) => ({ field: i.path.join('.') || '(body)', message: i.message })),
      }),
    );

  app.get('/api/v1/mailboxes', async (req, reply) => {
    if (!(await guard(req, reply, false))) return reply;
    const all = await deps.store.list();
    return reply.code(200).send({ mailboxes: await Promise.all(all.map((m) => view(m, deps))) });
  });

  app.get('/api/v1/mailboxes/:id', async (req, reply) => {
    if (!(await guard(req, reply, false))) return reply;
    const id = (req.params as { id: string }).id;
    const mb = uuid.safeParse(id).success ? await deps.store.get(id) : null;
    if (!mb) return notFound(reply, 'Nie ma takiej skrzynki.');
    return reply.code(200).send(await view(mb, deps));
  });

  app.post('/api/v1/mailboxes', async (req, reply) => {
    const who = await guard(req, reply, true);
    if (!who) return reply;
    const p = CreateSchema.safeParse(req.body);
    if (!p.success) return invalid(reply, p.error.issues);
    const r = await deps.service.create({ code: p.data.code, name: p.data.name, kind: p.data.kind, positionId: p.data.position_id ?? null }, { id: who.id }, randomUUID());
    if (!r.ok) return send(reply, r.error);
    return reply.code(201).send(await view(r.value, deps));
  });

  app.post('/api/v1/mailboxes/:id/members', async (req, reply) => {
    const who = await guard(req, reply, true);
    if (!who) return reply;
    const id = (req.params as { id: string }).id;
    if (!uuid.safeParse(id).success) return notFound(reply, 'Nie ma takiej skrzynki.');
    const p = MemberSchema.safeParse(req.body);
    if (!p.success) return invalid(reply, p.error.issues);
    const r = await deps.service.assign(id, p.data.person_id, p.data.access, { id: who.id, bypassManage: true }, randomUUID());
    if (!r.ok) return send(reply, r.error);
    return reply.code(r.value.created ? 201 : 200).send(await view((await deps.store.get(id))!, deps));
  });

  app.delete('/api/v1/mailboxes/:id/members/:personId', async (req, reply) => {
    const who = await guard(req, reply, true);
    if (!who) return reply;
    const { id, personId } = req.params as { id: string; personId: string };
    if (!uuid.safeParse(id).success || !uuid.safeParse(personId).success) return notFound(reply, 'Nie ma takiego czlonka skrzynki.');
    const r = await deps.service.unassign(id, personId, { id: who.id, bypassManage: true }, randomUUID());
    if (!r.ok) return send(reply, r.error);
    return reply.code(200).send(await view((await deps.store.get(id))!, deps));
  });

  app.post('/api/v1/mailboxes/:id/archive', async (req, reply) => {
    const who = await guard(req, reply, true);
    if (!who) return reply;
    const id = (req.params as { id: string }).id;
    if (!uuid.safeParse(id).success) return notFound(reply, 'Nie ma takiej skrzynki.');
    const r = await deps.service.archive(id, { id: who.id }, randomUUID());
    if (!r.ok) return send(reply, r.error);
    return reply.code(200).send(await view(r.value, deps));
  });
}
