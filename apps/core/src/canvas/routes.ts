import { createError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { guardRead } from '../documents/routes.js';
import { sendError, sendValidation } from '../http/reply.js';
import type { AdminIdentity } from '../safety/routes.js';
import { CanvasConflictError, CanvasLockedError, type CanvasDoc, type EditInput } from './canvas.js';

// W19: odczyt Shared Canvas dla UI. Ksztalt = CanvasDocView z apps/web/src/canvas/CanvasEditor.tsx
// (camelCase: id, version, fields, lockedBy, lockExpiresAt jako ISO). Store: PgCanvasStore (tresc z pii_vault
// przez PiiVaultCanvasContent) lub InMemoryCanvasStore.

export interface CanvasReadStore {
  get(id: string): CanvasDoc | Promise<CanvasDoc>;
}

// W19: zapis (PUT) = edycja z blokowaniem optymistycznym i blokada miekka; InMemoryCanvasStore i PgCanvasStore spelniaja port.
export interface CanvasStore extends CanvasReadStore {
  edit(id: string, input: EditInput): CanvasDoc | Promise<CanvasDoc>;
}

export interface CanvasRouteDeps {
  store: CanvasStore;
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
}

const IdParams = z.object({ id: z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9._:-]+$/) });

// Body zgodny z CanvasEditor: { base_version, fields }. Pola Canvas to teksty (tresc laduje w pii_vault).
const PutBody = z
  .object({
    base_version: z.number().int().min(1),
    fields: z
      .record(z.string().min(1).max(128), z.string().max(100_000))
      .refine((f) => Object.keys(f).length > 0 && Object.keys(f).length <= 200, { message: 'Podaj od 1 do 200 pol.' }),
  })
  .strict();

const EDIT_ROLES = new Set(['admin', 'approver', 'compliance']);

export function canvasView(d: CanvasDoc) {
  return {
    id: d.id,
    version: d.version,
    fields: d.fields,
    lockedBy: d.lockedBy,
    lockExpiresAt: d.lockExpiresAt ? d.lockExpiresAt.toISOString() : null,
  };
}

export function registerCanvasRoutes(app: FastifyInstance, deps: CanvasRouteDeps): void {
  app.get('/api/v1/canvas/:id', async (req, reply) => {
    if (!(await guardRead(req, reply, deps.authenticate, 'Canvas'))) return reply;
    const p = IdParams.safeParse(req.params);
    if (!p.success) return sendValidation(reply, randomUUID(), 'Niepoprawny identyfikator Canvas.', p.error.issues);
    let doc: CanvasDoc;
    try {
      doc = await deps.store.get(p.data.id);
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('Brak dokumentu')) {
        return sendError(reply, createError({ code: 'NOT_FOUND', message: 'Nie ma takiego dokumentu Canvas.', correlation_id: randomUUID() }));
      }
      throw e;
    }
    return reply.code(200).send(canvasView(doc));
  });

  app.put('/api/v1/canvas/:id', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) return sendError(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    if (!EDIT_ROLES.has(who.role)) {
      return sendError(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do edycji Canvas.', correlation_id: cid }));
    }
    const p = IdParams.safeParse(req.params);
    if (!p.success) return sendValidation(reply, cid, 'Niepoprawny identyfikator Canvas.', p.error.issues);
    const b = PutBody.safeParse(req.body);
    if (!b.success) return sendValidation(reply, cid, 'Niepoprawne dane edycji Canvas.', b.error.issues);
    try {
      const doc = await deps.store.edit(p.data.id, { baseVersion: b.data.base_version, editor: who.id, fields: b.data.fields });
      return reply.code(200).send(canvasView(doc));
    } catch (e) {
      // Klient (interpretCanvasError) czyta z ciala: 409 -> current_version + diff, 423 -> locked_by.
      if (e instanceof CanvasConflictError) {
        const err = createError({ code: 'CONFLICT', message: 'Konflikt wersji Canvas.', correlation_id: cid });
        return reply.code(409).send({ ...err, current_version: e.currentVersion, diff: e.diff });
      }
      if (e instanceof CanvasLockedError) {
        const err = createError({ code: 'CONFLICT', message: 'Dokument Canvas jest zablokowany przez innego edytora.', correlation_id: cid });
        return reply.code(423).send({ ...err, locked_by: e.lockedBy });
      }
      if (e instanceof Error && e.message.startsWith('Brak dokumentu')) {
        return sendError(reply, createError({ code: 'NOT_FOUND', message: 'Nie ma takiego dokumentu Canvas.', correlation_id: cid }));
      }
      throw e;
    }
  });
}
