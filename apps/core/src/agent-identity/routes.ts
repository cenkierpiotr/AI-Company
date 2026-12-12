import { createError, type ActionableError, type AuditSink } from '@acos/contracts';
import type { StyleProfile } from '@acos/db';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendError, sendValidation } from '../http/reply.js';
import type { AdminIdentity } from '../safety/routes.js';

// W22: wersje profilu agenta (OIC-T02). Konsument AgentIdentityRepo.addProfileVersion.
// Styl (ton, cechy, zwroty) to dane techniczne bez PII; do audytu trafiaja wylacznie identyfikatory i numer wersji.
export interface ProfileVersionView {
  id: string;
  version: number;
  isActive: boolean;
  jobTitle: string;
  createdBy: string | null;
  createdAt: string;
  style: StyleProfile;
}

export interface ProfileVersionStore {
  add(identityId: string, input: { jobTitle: string; style: ProfileVersionView['style']; createdBy: string; similarityThreshold?: number }, correlationId: string): Promise<{ id: string; version: number }>;
  list(identityId: string): Promise<ProfileVersionView[] | undefined>;
}

export interface ProfileVersionRouteDeps {
  store: ProfileVersionStore;
  audit: AuditSink;
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
}

const IdParams = z.object({ id: z.string().uuid() });
const list = z.array(z.string().trim().min(1).max(80));

const PostBody = z
  .object({
    job_title: z.string().trim().min(1).max(120),
    style: z
      .object({
        role_code: z.string().regex(/^[a-z0-9_]{2,48}$/),
        tone: z.enum(['formal', 'neutral', 'warm', 'concise', 'direct']),
        traits: list.min(2).max(8),
        phrases: list.min(1).max(8),
        formality: z.number().min(0).max(1),
        avg_sentence_words: z.number().int().min(1).max(80),
      })
      .strict(),
    similarity_threshold: z.number().gt(0).lte(1).optional(),
  })
  .strict();

const isActionable = (e: unknown): e is ActionableError =>
  typeof e === 'object' && e !== null && 'code' in e && 'correlation_id' in e && (e as { code: unknown }).code === 'VALIDATION_FAILED';

const view = (v: ProfileVersionView) => ({
  id: v.id,
  version: v.version,
  is_active: v.isActive,
  job_title: v.jobTitle,
  created_by: v.createdBy,
  created_at: v.createdAt,
  style: {
    role_code: v.style.roleCode,
    tone: v.style.tone,
    traits: v.style.traits,
    phrases: v.style.phrases,
    formality: v.style.formality,
    avg_sentence_words: v.style.avgSentenceWords,
  },
});

export function registerProfileVersionRoutes(app: FastifyInstance, deps: ProfileVersionRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: Parameters<typeof sendError>[0], cid: string): Promise<AdminIdentity | undefined> => {
    const who = await deps.authenticate(req);
    if (!who) {
      sendError(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin' && who.role !== 'approver') {
      sendError(reply, createError({ code: 'FORBIDDEN', message: 'Wersje profilu agenta wymagaja roli admin lub approver.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  app.post('/api/v1/agents/:id/profile-versions', async (req, reply) => {
    const cid = randomUUID();
    const who = await guard(req, reply, cid);
    if (!who) return reply;
    const p = IdParams.safeParse(req.params);
    if (!p.success) return sendValidation(reply, cid, 'Niepoprawny identyfikator agenta.', p.error.issues);
    const b = PostBody.safeParse(req.body);
    if (!b.success) return sendValidation(reply, cid, 'Niepoprawne dane wersji profilu.', b.error.issues);
    const d = b.data;
    try {
      const r = await deps.store.add(
        p.data.id,
        {
          jobTitle: d.job_title,
          style: {
            roleCode: d.style.role_code,
            tone: d.style.tone,
            traits: d.style.traits,
            phrases: d.style.phrases,
            formality: d.style.formality,
            avgSentenceWords: d.style.avg_sentence_words,
          },
          createdBy: who.id,
          ...(d.similarity_threshold !== undefined ? { similarityThreshold: d.similarity_threshold } : {}),
        },
        cid,
      );
      await deps.audit.append({
        actor: { kind: 'human', id: who.id },
        action: 'agent.profile_version_added',
        meta: { subject_id: p.data.id, version: r.version, version_id: r.id },
      });
      return reply.code(201).send({ id: r.id, version: r.version });
    } catch (e) {
      if (isActionable(e)) return sendError(reply, e);
      throw e;
    }
  });

  app.get('/api/v1/agents/:id/profile-versions', async (req, reply) => {
    const cid = randomUUID();
    if (!(await guard(req, reply, cid))) return reply;
    const p = IdParams.safeParse(req.params);
    if (!p.success) return sendValidation(reply, cid, 'Niepoprawny identyfikator agenta.', p.error.issues);
    const versions = await deps.store.list(p.data.id);
    if (!versions) return sendError(reply, createError({ code: 'NOT_FOUND', message: 'Nie ma takiej tozsamosci agenta.', correlation_id: cid }));
    return reply.code(200).send({ versions: versions.map(view) });
  });
}
