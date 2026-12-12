import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { DEPARTMENT_LABELS, type DepartmentCode } from './types.js';
import { ProfilesError, type ProfilesService } from './service.js';

export interface ProfilesIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface ProfilesRouteDeps {
  /** undefined = modul wylaczony (PROFILES_ENABLED != 1). */
  service?: Pick<ProfilesService, 'proposeProfile' | 'applyProfile' | 'getState' | 'visibleDepartments' | 'setDepartment' | 'addExternalSigner' | 'revokeExternalSigner'>;
  authenticate(req: FastifyRequest): Promise<ProfilesIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};

const str = (b: unknown, k: string): string | undefined => {
  const v = (b as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === 'string' && v.length > 0 && v.length < 400 ? v : undefined;
};

/** Trasy profili: zmiany tylko rola admin; GET dzialow (do ukrywania pozycji w UI) dla kazdego zalogowanego. */
export function registerProfilesRoutes(app: FastifyInstance, deps: ProfilesRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply, admin: boolean): Promise<ProfilesIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (admin && who.role !== 'admin') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do konfiguracji profilu firmy.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  const run = async (reply: FastifyReply, fn: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ProfilesError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  };

  const post = (path: string, handler: (who: ProfilesIdentity, body: unknown, svc: NonNullable<ProfilesRouteDeps['service']>) => Promise<unknown>): void => {
    app.post(`/api/v1/profiles/${path}`, async (req, reply) => {
      const who = await guard(req, reply, true);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'PROFILES_DISABLED' });
      const svc = deps.service;
      return run(reply, () => handler(who, req.body, svc));
    });
  };

  const human = (w: ProfilesIdentity) => ({ kind: 'human' as const, id: w.id });
  const solo = (b: unknown): boolean => (b as { soloMode?: unknown } | null)?.soloMode === true;

  post('propose', async (w, b, s) => ({ ok: true, ...(await s.proposeProfile({ profile: str(b, 'profile') ?? '', soloMode: solo(b) }, human(w))) }));
  post('apply', async (w, b, s) => ({ ok: true, ...(await s.applyProfile({ profile: str(b, 'profile') ?? '', soloMode: solo(b) }, human(w))) }));
  post('departments', async (w, b, s) => ({ ok: true, department: await s.setDepartment(str(b, 'code') ?? '', (b as { enabled?: unknown } | null)?.enabled === true, human(w)) }));
  post('signers', async (w, b, s) => ({ ok: true, ...(await s.addExternalSigner({ personRef: str(b, 'personRef') ?? '', role: str(b, 'role') ?? '' }, human(w))) }));
  post('signers/revoke', async (w, b, s) => ({ ok: true, revoked: await s.revokeExternalSigner(str(b, 'personRef') ?? '', human(w)) }));

  app.get('/api/v1/profiles/state', async (req, reply) => {
    const who = await guard(req, reply, true);
    if (!who) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'PROFILES_DISABLED' });
    return { ok: true, ...(await deps.service.getState()) };
  });

  /** Dzialy widoczne w UI web: kod i etykieta. Modul wylaczony = brak ukrywania (wszystko widoczne, kompatybilnosc wstecz). */
  app.get('/api/v1/profiles/visible-departments', async (req, reply) => {
    const who = await guard(req, reply, false);
    if (!who) return reply;
    if (!deps.service) return { ok: true, filtering: false, departments: [] };
    const codes: DepartmentCode[] = await deps.service.visibleDepartments();
    return { ok: true, filtering: true, departments: codes.map((code) => ({ code, label: DEPARTMENT_LABELS[code] })) };
  });
}
