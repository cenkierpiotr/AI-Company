import { createError, toHttp } from '@acos/contracts';
import { isPublicPath } from './public-paths.js';
import { randomBytes, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import type { AccountStore } from '../auth/accounts.js';
import { resolveSessionContext } from '../auth/authenticate.js';
import type { SessionService } from '../auth/sessions.js';
import { buildCsp } from './security-headers.js';

// Handler Next (app.getRequestHandler()) opakowany do postaci niezależnej od Next, dla testów.
export type WebHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

export interface WebDeps {
  handler: WebHandler;
  sessions: SessionService;
  accounts: AccountStore;
  secureCookies: boolean;
}

// /zgloszenie jest publiczne (kanał anonimowy M1-T15): strona działa bez sesji.
const isPublic = isPublicPath;

/** R1-QS-01: no-store tylko dla HTML i danych; statyki (hashowane chunki, fonty, awatary) mogą być cache'owane. */
export function cacheControlFor(path: string): string | undefined {
  if (path.startsWith('/_next/static/')) return 'public, max-age=31536000, immutable';
  if (path.startsWith('/ui/avatars/') || path.startsWith('/fonts/')) return 'public, max-age=86400';
  if (path === '/icon.svg') return 'public, max-age=86400';
  return 'no-store';
}

// Wszystko co nie jest /api ani /healthz trafia do Next. Strażnik sesji działa przed Next
// (302 na /login); strony dodatkowo wołają requireSession(minRole) po stronie Next.
export function registerWeb(app: FastifyInstance, deps: WebDeps): void {
  app.setNotFoundHandler(async (req, reply) => {
    const path = req.url.split('?')[0] ?? '/';
    if (path.startsWith('/api') || path === '/healthz') {
      const h = toHttp(createError({ code: 'NOT_FOUND', message: 'Nie znaleziono zasobu.', correlation_id: randomUUID() }));
      return reply.code(h.status).headers(h.headers).send(h.body);
    }
    const ctx = await resolveSessionContext(req, deps);
    if (!ctx && !isPublic(path)) return reply.code(302).header('Location', '/login').send();
    if (ctx && path === '/login') return reply.code(302).header('Location', '/').send();

    const csp = buildCsp(randomBytes(16).toString('base64url'));
    // Next odczytuje nonce z nagłówka CSP żądania i dokleja go do własnych skryptów.
    req.raw.headers['content-security-policy'] = csp;
    const headers: Record<string, unknown> = { ...reply.getHeaders(), 'content-security-policy': csp, 'x-content-type-options': 'nosniff' };
    const cache = cacheControlFor(path);
    if (cache) headers['cache-control'] = cache;
    for (const [k, v] of Object.entries(headers)) if (v !== undefined) reply.raw.setHeader(k, v as string | string[] | number);
    reply.hijack();
    try {
      await deps.handler(req.raw, reply.raw);
    } catch (err) {
      app.log.error({ err }, 'web handler failed');
      if (!reply.raw.headersSent) {
        reply.raw.statusCode = 500;
        reply.raw.setHeader('content-type', 'text/plain; charset=utf-8');
      }
      if (!reply.raw.writableEnded) reply.raw.end('Błąd serwera.');
    }
  });
}
