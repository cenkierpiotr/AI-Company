import { createError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AclSubject } from '../acl/filter.js';
import { sendError, sendValidation } from '../http/reply.js';

// W19: GET /api/v1/kb/search. Ksztalt zgodny z KbHitView w apps/web/src/documents/model.ts.
// ACL i taint (trust) egzekwuje port wyszukiwania w SQL przed rankingiem (deny by default).

export interface KbHitDto {
  chunk_id: string;
  article_id: string;
  title: string;
  snippet: string;
  score: number;
  trust: 'trusted' | 'untrusted';
}

export interface KbSearchPort {
  search(q: string, opts: { limit: number; subject: AclSubject }): Promise<KbHitDto[]>;
}

export interface KbRouteDeps {
  search: KbSearchPort;
  /** Czlowiek z sesja; zwraca takze czlonkostwa potrzebne filtrowi ACL. */
  authenticate(req: FastifyRequest): Promise<{ personId: string; teamIds?: string[]; orgUnitIds?: string[] } | undefined>;
}

const Query = z
  .object({ q: z.string().trim().min(1).max(500), limit: z.coerce.number().int().min(1).max(50).default(20) })
  .strict();

export function registerKbRoutes(app: FastifyInstance, deps: KbRouteDeps): void {
  const run = async (req: FastifyRequest, reply: FastifyReply, input: unknown): Promise<FastifyReply> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      return sendError(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    }
    const p = Query.safeParse(input);
    if (!p.success) return sendValidation(reply, cid, 'Niepoprawne zapytanie wyszukiwania.', p.error.issues);
    const subject: AclSubject = {
      kind: 'human',
      personId: who.personId,
      teamIds: who.teamIds ?? [],
      orgUnitIds: who.orgUnitIds ?? [],
    };
    const hits = await deps.search.search(p.data.q, { limit: p.data.limit, subject });
    return reply.code(200).send({ hits });
  };

  app.get('/api/v1/kb/search', (req, reply) => run(req, reply, req.query));
  // W6: alias ze spec ("POST /api/v1/knowledge/query"); ta sama logika, ACL i taint co /kb/search.
  app.get('/api/v1/knowledge/query', (req, reply) => run(req, reply, req.query));
  app.post('/api/v1/knowledge/query', (req, reply) => {
    const b = req.body && typeof req.body === 'object' ? { ...(req.body as Record<string, unknown>) } : {};
    if (b['q'] === undefined && b['query'] !== undefined) {
      b['q'] = b['query'];
      delete b['query'];
    }
    return run(req, reply, b);
  });
}
