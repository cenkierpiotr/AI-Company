import { createError, roleAtLeast, toHttp, type AuditSink } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AdminIdentity } from '../safety/routes.js';
import { channelSchemas, type ChannelCatalog } from './channel-catalog.js';
import { type AddressBookRepo, type ContactPatch, type ContactRow, type PiiReader } from './repo.js';

// OIC-T04: API ksiazki adresowej. Dostep: rola >= approver (viewer 403, brak sesji 401).
// Kontakt widoczny gdy rola >= min_role. Imie i nazwisko: approver+. Mail i telefon: compliance+ (inaczej null).
// Zapis (POST/PATCH/DELETE=archiwizacja): tylko admin. PII czytane z pii_vault przez *_ref, odczyt audytowany.

export interface AddressBookRouteDeps {
  repo: AddressBookRepo;
  pii: PiiReader;
  // OIC-T12: rejestr kanalow (T08), wzgledem ktorego waliduje sie channels i preferred_channel.
  channels: ChannelCatalog;
  audit: AuditSink;
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
}

const Text = z.string().trim().min(1).max(120);
const PiiText = z.string().trim().min(1).max(254);
const MinRole = z.enum(['approver', 'compliance', 'admin']);
const Profile = z.string().trim().min(1).max(1000);
const Kind = z.enum(['human', 'agent', 'mailbox']);

function buildSchemas(catalog: ChannelCatalog) {
const { Channel, Channels } = channelSchemas(catalog);
const CreateSchema = z
  .object({
    kind: Kind,
    agent_id: z.string().uuid().nullable().optional(),
    first_name: PiiText,
    last_name: PiiText,
    email: PiiText.nullable().optional(),
    phone: PiiText.nullable().optional(),
    photo_ref: z.string().uuid().nullable().optional(),
    job_title: Text.nullable().optional(),
    department: Text.nullable().optional(),
    min_role: MinRole.optional(),
    channels: Channels.optional(),
    preferred_channel: Channel.nullable().optional(),
    personality_profile: Profile.nullable().optional(),
    communication_style: Profile.nullable().optional(),
  })
  .strict()
  .refine((b) => b.kind !== 'agent' || !!b.agent_id, { message: 'agent_id wymagany dla kind=agent', path: ['agent_id'] })
  .refine((b) => !b.preferred_channel || (b.channels ?? []).includes(b.preferred_channel), {
    message: 'preferred_channel musi nalezec do channels',
    path: ['preferred_channel'],
  })
  .refine((b) => b.kind === 'agent' || (!b.personality_profile && !b.communication_style), {
    message: 'profil osobowosciowy i styl komunikacji dotycza tylko agentow',
    path: ['personality_profile'],
  });

const PatchSchema = z
  .object({
    first_name: PiiText.optional(),
    last_name: PiiText.optional(),
    email: PiiText.nullable().optional(),
    phone: PiiText.nullable().optional(),
    photo_ref: z.string().uuid().nullable().optional(),
    job_title: Text.nullable().optional(),
    department: Text.nullable().optional(),
    min_role: MinRole.optional(),
    channels: Channels.optional(),
    preferred_channel: Channel.nullable().optional(),
    personality_profile: Profile.nullable().optional(),
    communication_style: Profile.nullable().optional(),
  })
  .strict();

return { CreateSchema, PatchSchema };
}

const QuerySchema = z.object({ kind: Kind.optional(), department: Text.optional(), include_archived: z.enum(['true', 'false']).optional() }).strict();

function send(reply: FastifyReply, e: ReturnType<typeof createError>): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

function validation(reply: FastifyReply, issues: z.ZodIssue[]): FastifyReply {
  return send(
    reply,
    createError({
      code: 'VALIDATION_FAILED',
      message: 'Niepoprawne dane kontaktu.',
      correlation_id: randomUUID(),
      field_errors: issues.map((i) => ({ field: i.path.join('.') || '(body)', message: i.message })),
    }),
  );
}

const notFound = (reply: FastifyReply): FastifyReply =>
  send(reply, createError({ code: 'NOT_FOUND', message: 'Nie ma takiego kontaktu.', correlation_id: randomUUID() }));

const isUuid = (v: string): boolean => z.string().uuid().safeParse(v).success;

export function registerAddressBookRoutes(app: FastifyInstance, deps: AddressBookRouteDeps): void {
  const { CreateSchema, PatchSchema } = buildSchemas(deps.channels);
  const guard = async (req: FastifyRequest, reply: FastifyReply, write: boolean): Promise<AdminIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      await deps.audit.append({ actor: { kind: 'system', id: 'address-book' }, action: 'address_book.access_denied', meta: { reason_code: 'unauthenticated' } });
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (!roleAtLeast(who.role, write ? 'admin' : 'approver')) {
      await deps.audit.append({
        actor: { kind: 'human', id: who.id },
        action: 'address_book.access_denied',
        meta: { reason_code: write ? 'write_requires_admin' : 'role_insufficient', scope: write ? 'write' : 'read' },
      });
      send(
        reply,
        createError({
          code: 'FORBIDDEN',
          message: write ? 'Zmiana ksiazki adresowej wymaga roli admin.' : 'Brak dostepu do ksiazki adresowej.',
          correlation_id: cid,
        }),
      );
      return undefined;
    }
    return who;
  };

  const readPii = async (ref: string | null): Promise<string | null> => {
    if (!ref) return null;
    try {
      return await deps.pii.read(ref);
    } catch {
      return null; // np. krypto-skasowane
    }
  };

  const view = async (who: AdminIdentity, c: ContactRow) => {
    const full = roleAtLeast(who.role, 'compliance');
    const email = full ? await readPii(c.emailRef) : null;
    const phone = full ? await readPii(c.phoneRef) : null;
    if (full && (c.emailRef || c.phoneRef)) {
      await deps.audit.append({
        actor: { kind: 'human', id: who.id },
        action: 'address_book.pii_read',
        meta: { subject_id: c.subjectId, target_id: c.id },
      });
    }
    return {
      id: c.id,
      kind: c.kind,
      agent_id: c.agentId,
      first_name: await readPii(c.firstNameRef),
      last_name: await readPii(c.lastNameRef),
      email,
      phone,
      photo_ref: c.photoRef,
      job_title: c.jobTitle,
      department: c.department,
      min_role: c.minRole,
      channels: c.channels,
      preferred_channel: c.preferredChannel,
      personality_profile: c.personalityProfile,
      communication_style: c.communicationStyle,
      archived: c.archived,
    };
  };

  const visible = (who: AdminIdentity, c: ContactRow): boolean => roleAtLeast(who.role, c.minRole);

  app.get('/api/v1/address-book', async (req, reply) => {
    const who = await guard(req, reply, false);
    if (!who) return reply;
    const q = QuerySchema.safeParse(req.query ?? {});
    if (!q.success) return validation(reply, q.error.issues);
    const rows = await deps.repo.list({
      ...(q.data.kind ? { kind: q.data.kind } : {}),
      ...(q.data.department ? { department: q.data.department } : {}),
      includeArchived: q.data.include_archived === 'true' && who.role === 'admin',
    });
    const contacts = [];
    for (const c of rows.filter((r) => visible(who, r))) contacts.push(await view(who, c));
    return reply.code(200).send({ contacts });
  });

  app.get('/api/v1/address-book/:id', async (req, reply) => {
    const who = await guard(req, reply, false);
    if (!who) return reply;
    const id = (req.params as { id: string }).id;
    if (!isUuid(id)) return notFound(reply);
    const c = await deps.repo.get(id);
    if (!c || !visible(who, c) || (c.archived && who.role !== 'admin')) return notFound(reply);
    return reply.code(200).send(await view(who, c));
  });

  app.post('/api/v1/address-book', async (req, reply) => {
    const who = await guard(req, reply, true);
    if (!who) return reply;
    const p = CreateSchema.safeParse(req.body);
    if (!p.success) return validation(reply, p.error.issues);
    const d = p.data;
    const c = await deps.repo.create({
      kind: d.kind,
      agentId: d.agent_id ?? null,
      firstName: d.first_name,
      lastName: d.last_name,
      email: d.email ?? null,
      phone: d.phone ?? null,
      photoRef: d.photo_ref ?? null,
      jobTitle: d.job_title ?? null,
      department: d.department ?? null,
      ...(d.min_role ? { minRole: d.min_role } : {}),
      channels: d.channels ?? [],
      preferredChannel: d.preferred_channel ?? null,
      personalityProfile: d.personality_profile ?? null,
      communicationStyle: d.communication_style ?? null,
    });
    await deps.audit.append({ actor: { kind: 'human', id: who.id }, action: 'address_book.created', meta: { subject_id: c.subjectId, target_id: c.id } });
    return reply.code(201).send(await view(who, c));
  });

  app.patch('/api/v1/address-book/:id', async (req, reply) => {
    const who = await guard(req, reply, true);
    if (!who) return reply;
    const p = PatchSchema.safeParse(req.body);
    if (!p.success) return validation(reply, p.error.issues);
    const id = (req.params as { id: string }).id;
    if (!isUuid(id)) return notFound(reply);
    const d = p.data;
    const patch: ContactPatch = {};
    if (d.first_name !== undefined) patch.firstName = d.first_name;
    if (d.last_name !== undefined) patch.lastName = d.last_name;
    if ('email' in d) patch.email = d.email ?? null;
    if ('phone' in d) patch.phone = d.phone ?? null;
    if ('photo_ref' in d) patch.photoRef = d.photo_ref ?? null;
    if ('job_title' in d) patch.jobTitle = d.job_title ?? null;
    if ('department' in d) patch.department = d.department ?? null;
    if (d.min_role) patch.minRole = d.min_role;
    if (d.channels !== undefined) patch.channels = d.channels;
    if ('preferred_channel' in d) patch.preferredChannel = d.preferred_channel ?? null;
    if ('personality_profile' in d) patch.personalityProfile = d.personality_profile ?? null;
    if ('communication_style' in d) patch.communicationStyle = d.communication_style ?? null;
    const cur = await deps.repo.get(id);
    if (!cur) return notFound(reply);
    const nextChannels = patch.channels ?? cur.channels;
    const nextPref = 'preferredChannel' in patch ? patch.preferredChannel : cur.preferredChannel;
    if (nextPref && !nextChannels.includes(nextPref)) {
      return validation(reply, [{ code: 'custom', path: ['preferred_channel'], message: 'preferred_channel musi nalezec do channels' }]);
    }
    const nextProfile = 'personalityProfile' in patch ? patch.personalityProfile : cur.personalityProfile;
    const nextStyle = 'communicationStyle' in patch ? patch.communicationStyle : cur.communicationStyle;
    if (cur.kind !== 'agent' && (nextProfile || nextStyle)) {
      return validation(reply, [{ code: 'custom', path: ['personality_profile'], message: 'profil osobowosciowy i styl komunikacji dotycza tylko agentow' }]);
    }
    const c = await deps.repo.update(id, patch);
    if (!c) return notFound(reply);
    await deps.audit.append({ actor: { kind: 'human', id: who.id }, action: 'address_book.updated', meta: { subject_id: c.subjectId, target_id: c.id } });
    return reply.code(200).send(await view(who, c));
  });

  app.delete('/api/v1/address-book/:id', async (req, reply) => {
    const who = await guard(req, reply, true);
    if (!who) return reply;
    const id = (req.params as { id: string }).id;
    if (!isUuid(id)) return notFound(reply);
    const c = await deps.repo.get(id);
    if (!c || !(await deps.repo.archive(id))) return notFound(reply);
    await deps.audit.append({ actor: { kind: 'human', id: who.id }, action: 'address_book.archived', meta: { subject_id: c.subjectId, target_id: c.id } });
    return reply.code(200).send({ ok: true, id });
  });
}
