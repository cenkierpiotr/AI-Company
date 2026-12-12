import { createError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendError, sendValidation } from '../http/reply.js';
import type { ChatOpsApproval } from './approval.js';
import type { SubscriptionStore } from './push.js';
import type { WebAuthnVerifier } from './webauthn.js';

// M2-T07: trasy ChatOps (zatwierdzanie kodem + opcjonalnie WebAuthn) i subskrypcje Web Push.
// Odpowiedzi nigdy nie zawieraja tresci szkicu, tylko kod, termin i payload_hash.

export interface ChatOpsIdentity {
  /** people.id (klucz obcy subskrypcji i poswiadczen). */
  id: string;
  role: 'viewer' | 'approver' | 'compliance' | 'admin';
}

export interface ChatOpsRouteDeps {
  approval: ChatOpsApproval;
  subs: SubscriptionStore;
  /** Gdy podany, odpowiedz na wydanie kodu zawiera challenge WebAuthn dla payload_hash. */
  webauthn?: WebAuthnVerifier;
  authenticate(req: FastifyRequest): Promise<ChatOpsIdentity | undefined>;
}

const IdSchema = z.string().uuid();
const SubscribeSchema = z
  .object({
    endpoint: z.string().url().max(2048).startsWith('https://'),
    keys: z.object({ p256dh: z.string().min(1).max(256), auth: z.string().min(1).max(256) }).strict(),
  })
  .strict();
const UnsubscribeSchema = z.object({ endpoint: z.string().url().max(2048) }).strict();
const ApproveSchema = z
  .object({
    code: z.string().min(4).max(16),
    shown_payload_hash: z.string().regex(/^[0-9a-f]{64}$/),
    assertion: z.unknown().optional(),
  })
  .strict();

const RegisterVerifySchema = z.object({ credential: z.object({ id: z.string().min(1) }).passthrough() }).strict();

export function registerChatOpsRoutes(app: FastifyInstance, deps: ChatOpsRouteDeps): void {
  const guard = async (
    req: FastifyRequest,
    reply: FastifyReply,
    cid: string,
    needApprover: boolean,
  ): Promise<ChatOpsIdentity | undefined> => {
    const who = await deps.authenticate(req);
    if (!who) {
      sendError(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (needApprover && who.role !== 'approver' && who.role !== 'admin') {
      sendError(reply, createError({ code: 'FORBIDDEN', message: 'Zatwierdzanie wymaga roli approver lub admin.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  app.post('/api/v1/chatops/push/subscriptions', async (req, reply) => {
    const cid = randomUUID();
    const who = await guard(req, reply, cid, false);
    if (!who) return reply;
    const p = SubscribeSchema.safeParse(req.body);
    if (!p.success) return sendValidation(reply, cid, 'Niepoprawna subskrypcja push.', p.error.issues);
    await deps.subs.add({ personId: who.id, endpoint: p.data.endpoint, keys: p.data.keys });
    return reply.code(204).send();
  });

  app.delete('/api/v1/chatops/push/subscriptions', async (req, reply) => {
    const cid = randomUUID();
    const who = await guard(req, reply, cid, false);
    if (!who) return reply;
    const p = UnsubscribeSchema.safeParse(req.body);
    if (!p.success) return sendValidation(reply, cid, 'Niepoprawny endpoint.', p.error.issues);
    // Usuwamy tylko wlasne subskrypcje (cudzego endpointu nie da sie wyrejestrowac).
    const own = await deps.subs.listFor(who.id);
    if (own.some((s) => s.endpoint === p.data.endpoint)) await deps.subs.remove(p.data.endpoint);
    return reply.code(204).send();
  });

  // Rejestracja klucza WebAuthn dla zalogowanej osoby (drugi czynnik zatwierdzen). Wylaczona (404) bez konfiguracji rpId/origin.
  app.post('/api/v1/chatops/webauthn/register/options', async (req, reply) => {
    const cid = randomUUID();
    const who = await guard(req, reply, cid, false);
    if (!who) return reply;
    if (!deps.webauthn) return sendError(reply, createError({ code: 'NOT_FOUND', message: 'WebAuthn nie jest skonfigurowany.', correlation_id: cid }));
    return reply.code(200).send(await deps.webauthn.registrationOptions(who.id));
  });

  app.post('/api/v1/chatops/webauthn/register/verify', async (req, reply) => {
    const cid = randomUUID();
    const who = await guard(req, reply, cid, false);
    if (!who) return reply;
    if (!deps.webauthn) return sendError(reply, createError({ code: 'NOT_FOUND', message: 'WebAuthn nie jest skonfigurowany.', correlation_id: cid }));
    const p = RegisterVerifySchema.safeParse(req.body);
    if (!p.success) return sendValidation(reply, cid, 'Niepoprawna odpowiedz rejestracji.', p.error.issues);
    const ok = await deps.webauthn.verifyRegistration(who.id, p.data.credential);
    if (!ok) return sendError(reply, createError({ code: 'VALIDATION_FAILED', message: 'Rejestracja klucza nieudana.', correlation_id: cid }));
    return reply.code(204).send();
  });

  app.post('/api/v1/chatops/approvals/:id/code', async (req, reply) => {
    const cid = randomUUID();
    const who = await guard(req, reply, cid, true);
    if (!who) return reply;
    const id = IdSchema.safeParse((req.params as { id: string }).id);
    if (!id.success) return sendValidation(reply, cid, 'Niepoprawny identyfikator.', [{ path: ['id'], message: 'oczekiwano UUID' }]);
    try {
      const r = await deps.approval.requestCode(id.data);
      return reply.code(200).send({
        code: r.code,
        expires_at: r.expiresAt.toISOString(),
        payload_hash: r.payloadHash,
        ...(deps.webauthn ? { webauthn_challenge: deps.webauthn.challengeFor(r.payloadHash) } : {}),
      });
    } catch {
      return sendError(reply, createError({ code: 'NOT_FOUND', message: 'Pozycja nie istnieje albo nie jest oczekujaca.', correlation_id: cid }));
    }
  });

  app.post('/api/v1/chatops/approvals/:id/approve', async (req, reply) => {
    const cid = randomUUID();
    const who = await guard(req, reply, cid, true);
    if (!who) return reply;
    const id = IdSchema.safeParse((req.params as { id: string }).id);
    if (!id.success) return sendValidation(reply, cid, 'Niepoprawny identyfikator.', [{ path: ['id'], message: 'oczekiwano UUID' }]);
    const p = ApproveSchema.safeParse(req.body);
    if (!p.success) return sendValidation(reply, cid, 'Niepoprawne ciało żądania.', p.error.issues);
    const r = await deps.approval.approve({
      approvalId: id.data,
      approverId: who.id,
      code: p.data.code,
      shownPayloadHash: p.data.shown_payload_hash,
      ...(p.data.assertion !== undefined ? { assertion: p.data.assertion } : {}),
    });
    if (!r.ok) return sendError(reply, r.error);
    return reply.code(200).send({ id: r.record.id, status: r.record.status });
  });
}
