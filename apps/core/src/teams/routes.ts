import { createError, toHttp, type AuditSink } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AdminIdentity } from '../safety/routes.js';
import { teamPermissions, type TeamMember } from './permissions.js';
import type { TeamRepo, TeamRow } from './repo.js';

// M2-T06: API zespolow. Odczyt: admin lub approver; zapis: tylko admin. Audyt przez subject_id/target_id.

export interface PermissionSource {
  /** Uprawnienia osoby (karta stanowiskowa) i, dla agenta, gorny limit z manifestu. */
  of(personId: string): Promise<{ permissions: readonly string[]; manifestPermissions?: readonly string[] }>;
}

export interface TeamRouteDeps {
  repo: TeamRepo;
  audit: AuditSink;
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
  permissions?: PermissionSource;
}

const CreateSchema = z
  .object({ name: z.string().trim().min(1).max(120), project_ref: z.string().trim().min(1).max(120).nullable().optional() })
  .strict();
const MemberSchema = z.object({ person_id: z.string().uuid(), role: z.enum(['lead', 'member']).default('member') }).strict();

function send(reply: FastifyReply, e: ReturnType<typeof createError>): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

function validation(reply: FastifyReply, issues: z.ZodIssue[]): FastifyReply {
  return send(
    reply,
    createError({
      code: 'VALIDATION_FAILED',
      message: 'Niepoprawne dane zespolu.',
      correlation_id: randomUUID(),
      field_errors: issues.map((i) => ({ field: i.path.join('.') || '(body)', message: i.message })),
    }),
  );
}

const notFound = (reply: FastifyReply, what: string): FastifyReply =>
  send(reply, createError({ code: 'NOT_FOUND', message: what, correlation_id: randomUUID() }));

async function view(t: TeamRow, src?: PermissionSource) {
  let effective: string[] = [];
  if (src && t.members.length > 0) {
    const ms: TeamMember[] = [];
    for (const m of t.members) {
      const p = await src.of(m.personId);
      ms.push({
        personId: m.personId,
        kind: m.kind,
        role: m.role,
        permissions: p.permissions,
        ...(p.manifestPermissions ? { manifestPermissions: p.manifestPermissions } : {}),
      });
    }
    effective = teamPermissions(ms);
  }
  return {
    id: t.id,
    name: t.name,
    project_ref: t.projectRef,
    members: t.members.map((m) => ({ person_id: m.personId, kind: m.kind, role: m.role })),
    effective_permissions: effective,
  };
}

export function registerTeamRoutes(app: FastifyInstance, deps: TeamRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply, write: boolean): Promise<AdminIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    const ok = write ? who.role === 'admin' : who.role === 'admin' || who.role === 'approver';
    if (!ok) {
      send(reply, createError({ code: 'FORBIDDEN', message: write ? 'Zmiana zespolow wymaga roli admin.' : 'Brak dostepu do zespolow.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  app.get('/api/v1/teams', async (req, reply) => {
    if (!(await guard(req, reply, false))) return reply;
    const teams = await deps.repo.list();
    return reply.code(200).send({ teams: await Promise.all(teams.map((t) => view(t, deps.permissions))) });
  });

  app.get('/api/v1/teams/:id', async (req, reply) => {
    if (!(await guard(req, reply, false))) return reply;
    const t = await deps.repo.get((req.params as { id: string }).id).catch(() => null);
    if (!t) return notFound(reply, 'Nie ma takiego zespolu.');
    return reply.code(200).send(await view(t, deps.permissions));
  });

  app.post('/api/v1/teams', async (req, reply) => {
    const who = await guard(req, reply, true);
    if (!who) return reply;
    const p = CreateSchema.safeParse(req.body);
    if (!p.success) return validation(reply, p.error.issues);
    const t = await deps.repo.create({ name: p.data.name, projectRef: p.data.project_ref ?? null });
    await deps.audit.append({ actor: { kind: 'human', id: who.id }, action: 'team.created', meta: { subject_id: t.id } });
    return reply.code(201).send(await view(t, deps.permissions));
  });

  app.post('/api/v1/teams/:id/members', async (req, reply) => {
    const who = await guard(req, reply, true);
    if (!who) return reply;
    const p = MemberSchema.safeParse(req.body);
    if (!p.success) return validation(reply, p.error.issues);
    const id = (req.params as { id: string }).id;
    if (!z.string().uuid().safeParse(id).success) return notFound(reply, 'Nie ma takiego zespolu.');
    const r = await deps.repo.addMember(id, p.data.person_id, p.data.role);
    if (r === 'unknown_team') return notFound(reply, 'Nie ma takiego zespolu.');
    if (r === 'unknown_person') return notFound(reply, 'Nie ma takiej osoby.');
    await deps.audit.append({
      actor: { kind: 'human', id: who.id },
      action: 'team.member_set',
      meta: { subject_id: id, target_id: p.data.person_id, kind: p.data.role },
    });
    const t = await deps.repo.get(id);
    return reply.code(r === 'added' ? 201 : 200).send(await view(t as TeamRow, deps.permissions));
  });

  app.delete('/api/v1/teams/:id/members/:personId', async (req, reply) => {
    const who = await guard(req, reply, true);
    if (!who) return reply;
    const { id, personId } = req.params as { id: string; personId: string };
    const uuid = z.string().uuid();
    if (!uuid.safeParse(id).success || !uuid.safeParse(personId).success) return notFound(reply, 'Nie ma takiego czlonka zespolu.');
    if (!(await deps.repo.removeMember(id, personId))) return notFound(reply, 'Nie ma takiego czlonka zespolu.');
    await deps.audit.append({
      actor: { kind: 'human', id: who.id },
      action: 'team.member_removed',
      meta: { subject_id: id, target_id: personId },
    });
    const t = await deps.repo.get(id);
    return reply.code(200).send(await view(t as TeamRow, deps.permissions));
  });
}
