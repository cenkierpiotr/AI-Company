import { createError, roleAtLeast } from '@acos/contracts';
import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AdminIdentity } from '../safety/routes.js';
import { sendError } from '../http/reply.js';
import { mimeForAsset, type PhotoAssetReader } from './assets.js';
import { PHOTO_AI_LABEL_CODE, PHOTO_AI_LABEL_TEXT } from './label.js';
import type { PhotoStore } from './store.js';

export const PHOTO_SERVE_PATH = '/api/v1/identity-photos/:photoRef/image';
export const photoServeUrl = (photoRef: string): string => `/api/v1/identity-photos/${photoRef}/image`;

export interface PhotoServeDeps {
  store: PhotoStore;
  assets: PhotoAssetReader;
  // Wzorzec ksiazki adresowej: sesja czlowieka z rola; brak sesji 401, rola < approver 403.
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
}

const UuidSchema = z.string().uuid();

// Serwuje zdjecie agenta po photo_ref (UUID agent_photos.id). Zdjecie jest syntetyczne i zawsze oznaczone etykieta AI.
export function registerPhotoServe(app: FastifyInstance, deps: PhotoServeDeps): void {
  app.get<{ Params: { photoRef: string } }>(PHOTO_SERVE_PATH, async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) return sendError(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    if (!roleAtLeast(who.role, 'approver')) {
      return sendError(reply, createError({ code: 'FORBIDDEN', message: 'Brak dostepu do zdjec.', correlation_id: cid }));
    }
    const notFound = () => reply.code(404).send({ error: 'photo_not_found' });
    if (!UuidSchema.safeParse(req.params.photoRef).success) return notFound();
    const rec = await deps.store.getByPhotoRef(req.params.photoRef);
    if (rec?.status !== 'ready' || !rec.assetRef || !rec.assetSha256) return notFound();
    const mime = mimeForAsset(rec.assetRef);
    const bytes = mime ? await deps.assets.read(rec.assetRef) : undefined;
    if (!mime || !bytes) return notFound();
    // Zasob musi zgadzac sie z hashem z webhooka; inaczej nie serwujemy (podmiana pliku).
    if (createHash('sha256').update(bytes).digest('hex') !== rec.assetSha256) return notFound();
    const etag = `"${rec.assetSha256}"`;
    reply.header('etag', etag).header('cache-control', 'private, max-age=86400').header('x-content-type-options', 'nosniff');
    reply.header('x-ai-generated', PHOTO_AI_LABEL_CODE).header('x-ai-label', encodeURIComponent(PHOTO_AI_LABEL_TEXT));
    if (req.headers['if-none-match'] === etag) return reply.code(304).send();
    return reply.code(200).header('content-type', mime).send(bytes);
  });
}
