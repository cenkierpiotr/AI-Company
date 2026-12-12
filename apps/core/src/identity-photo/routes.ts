import { createError, SystemClock, type Clock } from '@acos/contracts';
import type { SecretStore } from '@acos/crypto';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sendError, sendValidation } from '../http/reply.js';
import { labelPhoto } from './label.js';
import { ENGINE_SECRET_NAME, NEXUS_SIGNATURE_HEADER, NEXUS_TIMESTAMP_HEADER, verifyNexusWebhook } from './signature.js';
import type { PhotoStore } from './store.js';

export const PHOTO_WEBHOOK_PATH = '/api/v1/identity-photos/webhook';

export interface PhotoWebhookDeps {
  secrets: SecretStore;
  store: PhotoStore;
  clock?: Clock;
  // Flaga przejsciowa: true = wymagaj znacznika czasu (nowy format). Domyslnie z env ACOS_OMNIUS_WEBHOOK_REQUIRE_TIMESTAMP=1.
  requireTimestamp?: boolean;
}

const WebhookSchema = z
  .object({
    jobId: z.string().min(4).max(128),
    status: z.enum(['completed', 'failed']),
    assetRef: z.string().min(1).max(512).optional(),
    assetSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    errorCode: z.string().regex(/^[a-z0-9_]{2,48}$/).optional(),
  })
  .passthrough();

// Webhook Omniusa: podpis X-Nexus-Signature (HMAC-SHA256 po `timestamp.body`, X-Nexus-Timestamp, okno 300 s; stary format po surowym body tylko gdy flaga nie wymaga) weryfikowany PRZED parsowaniem.
export function registerPhotoWebhook(app: FastifyInstance, deps: PhotoWebhookDeps): void {
  const clock = deps.clock ?? new SystemClock();
  const requireTimestamp = deps.requireTimestamp ?? process.env['ACOS_OMNIUS_WEBHOOK_REQUIRE_TIMESTAMP'] === '1';
  void app.register(async (scope) => {
    scope.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => done(null, body));
    scope.post(PHOTO_WEBHOOK_PATH, async (req, reply) => {
      const cid = randomUUID();
      const raw = typeof req.body === 'string' ? req.body : '';
      const secret = (await deps.secrets.get(ENGINE_SECRET_NAME)).toString('utf8');
      const verdict = verifyNexusWebhook({
        secret,
        rawBody: raw,
        signatureHeader: req.headers[NEXUS_SIGNATURE_HEADER] as string | undefined,
        timestampHeader: req.headers[NEXUS_TIMESTAMP_HEADER] as string | undefined,
        clock,
        requireTimestamp,
      });
      if (verdict.ok && verdict.format === 'legacy') {
        req.log.warn({ correlation_id: cid }, 'Webhook Omniusa w starym formacie podpisu (bez znacznika czasu); format przestarzaly.');
      }
      if (!verdict.ok) {
        return sendError(reply, createError({ code: 'UNAUTHENTICATED', message: 'Niepoprawny podpis webhooka.', correlation_id: cid }));
      }
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return sendValidation(reply, cid, 'Niepoprawny JSON.', [{ path: [], message: 'Niepoprawny JSON.' }]);
      }
      const parsed = WebhookSchema.safeParse(json);
      if (!parsed.success) return sendValidation(reply, cid, 'Niepoprawny webhook.', parsed.error.issues);
      const p = parsed.data;
      const existing = await deps.store.get(p.jobId);
      if (!existing) return reply.code(404).send({ error: 'unknown_job' });
      if (p.status === 'completed') {
        if (!p.assetRef || !p.assetSha256) {
          return sendValidation(reply, cid, 'Brak assetRef lub assetSha256.', [{ path: ['assetRef'], message: 'Wymagane dla completed.' }]);
        }
        await deps.store.complete(p.jobId, { assetRef: p.assetRef, assetSha256: p.assetSha256 });
      } else {
        await deps.store.fail(p.jobId, p.errorCode ?? 'omnius_failed');
      }
      const now = await deps.store.get(p.jobId);
      return reply.code(200).send(labelPhoto({ jobId: p.jobId, status: now?.status }));
    });
  });
}
