import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { FeatureSettingsService } from './feature-service.js';
import { isFeatureKey, parseFeatureInput } from './features.js';

export interface FeatureRouteIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface FeatureRouteDeps {
  service: FeatureSettingsService;
  /** Uwierzytelnienie dostarcza aplikacja; undefined = brak uwierzytelnienia. Wymagany czlowiek z rola admin. */
  authenticate(req: FastifyRequest): Promise<FeatureRouteIdentity | undefined>;
}

function send(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

/** GET /api/settings/features oraz PUT /api/settings/features/:key. Tylko admin; zapis audytowany (settings.feature.changed). */
export function registerFeatureSettingsRoutes(app: FastifyInstance, deps: FeatureRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply, cid: string): Promise<FeatureRouteIdentity | null> => {
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return null;
    }
    if (who.role !== 'admin') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Wymagana rola admin.', correlation_id: cid }));
      return null;
    }
    return who;
  };

  app.get('/api/settings/features', async (req, reply) => {
    const cid = randomUUID();
    if (!(await guard(req, reply, cid))) return reply;
    return reply.code(200).send({ features: await deps.service.list() });
  });

  app.put<{ Params: { key: string } }>('/api/settings/features/:key', async (req, reply) => {
    const cid = randomUUID();
    const who = await guard(req, reply, cid);
    if (!who) return reply;
    const key = req.params.key;
    if (!isFeatureKey(key)) {
      return send(reply, createError({ code: 'VALIDATION_FAILED', message: 'Nieznany klucz przełącznika.', correlation_id: cid, field_errors: [{ field: 'key', message: 'nieznany klucz' }] }));
    }
    const parsed = parseFeatureInput(key, req.body);
    if (!parsed.ok) {
      return send(reply, createError({ code: 'VALIDATION_FAILED', message: 'Niepoprawne ciało żądania.', correlation_id: cid, field_errors: parsed.errors }));
    }
    await deps.service.set(key, parsed.value, who.id);
    const view = (await deps.service.list()).find((f) => f.key === key);
    return reply.code(200).send({ ok: true, feature: view });
  });
}
