import type { FastifyInstance } from 'fastify';

/** W3: globalny CORS i rate limit rdzenia (bez zewnetrznych zaleznosci, zegar wstrzykiwany). */

export function parseCorsOrigins(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((x) => x.trim().replace(/\/+$/, ''))
    .filter((x) => x !== '' && x !== '*');
}

export interface CorsOptions {
  /** Dokladne originy (np. https://app.example.pl). Pusta lista = brak zgody dla jakiegokolwiek origin. */
  origins: readonly string[];
}

/**
 * Restrykcyjny CORS: naglowki Access-Control-Allow-* tylko dla originow z listy (nigdy `*`).
 * Preflight od obcego origin dostaje 403, od dozwolonego 204. Zapytania bez Origin (same-origin, serwer-serwer) bez zmian.
 */
export function registerCors(app: FastifyInstance, opts: CorsOptions): void {
  const allowed = new Set(opts.origins);
  app.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin;
    if (typeof origin !== 'string') return;
    const ok = allowed.has(origin);
    if (ok) {
      void reply.header('Access-Control-Allow-Origin', origin);
      void reply.header('Access-Control-Allow-Credentials', 'true');
      void reply.header('Vary', 'Origin');
    }
    const isPreflight = req.method === 'OPTIONS' && typeof req.headers['access-control-request-method'] === 'string';
    if (isPreflight) {
      if (!ok) return reply.code(403).send({ error: 'CORS: origin niedozwolony' });
      void reply.header('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      void reply.header('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-CSRF-Token');
      void reply.header('Access-Control-Max-Age', '600');
      return reply.code(204).send();
    }
    return undefined;
  });
}

export interface RateLimitConfig {
  windowMs: number;
  /** Limit zapytan na okno na klucz (IP) dla wszystkich tras. */
  max: number;
  /** Ostrzejszy limit dla tras auth i webhookow. */
  strictMax: number;
  /** Czy sciezka jest "wrazliwa" (auth/webhook). */
  isStrict: (path: string) => boolean;
  /** Zrodlo czasu w ms (Clock); wstrzykiwane, bo Date.now() jest zakazane. */
  nowMs: () => number;
  /** Sciezki zwolnione z limitu (np. healthz dla orkiestratora). */
  exempt?: readonly string[];
}

export const DEFAULT_RATE_LIMIT = { windowMs: 60_000, max: 600, strictMax: 30 } as const;

const STRICT_RE = /^\/api\/v1\/auth\/|^\/api\/v1\/identity-photos\/webhook|^\/v1\/channels\/(sip\/events|sms\/callback)\//;
export const isStrictPath = (path: string): boolean => STRICT_RE.test(path);

function posInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** ACOS_RATE_LIMIT_MAX, ACOS_RATE_LIMIT_STRICT_MAX, ACOS_RATE_LIMIT_WINDOW_MS; ACOS_RATE_LIMIT=off wylacza (tylko dev). */
export function rateLimitFromEnv(env: Record<string, string | undefined>, nowMs: () => number): RateLimitConfig | undefined {
  if (env['ACOS_RATE_LIMIT'] === 'off') return undefined;
  return {
    windowMs: posInt(env['ACOS_RATE_LIMIT_WINDOW_MS'], DEFAULT_RATE_LIMIT.windowMs),
    max: posInt(env['ACOS_RATE_LIMIT_MAX'], DEFAULT_RATE_LIMIT.max),
    strictMax: posInt(env['ACOS_RATE_LIMIT_STRICT_MAX'], DEFAULT_RATE_LIMIT.strictMax),
    isStrict: isStrictPath,
    nowMs,
    exempt: ['/healthz'],
  };
}

const MAX_KEYS = 50_000;

/** Limiter okna stalego w pamieci procesu: klucz = IP + klasa (global/strict). Odpowiedz 429 przez wspolny error handler. */
export function registerRateLimit(app: FastifyInstance, cfg: RateLimitConfig): void {
  const rows = new Map<string, { start: number; count: number }>();
  app.addHook('onRequest', async (req, reply) => {
    const path = req.url.split('?')[0] ?? req.url;
    if (cfg.exempt?.includes(path)) return;
    const strict = cfg.isStrict(path);
    const limit = strict ? cfg.strictMax : cfg.max;
    const key = `${strict ? 's' : 'g'}:${req.ip}`;
    const now = cfg.nowMs();
    if (rows.size > MAX_KEYS) {
      for (const [k, v] of rows) if (now - v.start >= cfg.windowMs) rows.delete(k);
      if (rows.size > MAX_KEYS) rows.clear();
    }
    let row = rows.get(key);
    if (!row || now - row.start >= cfg.windowMs) {
      row = { start: now, count: 0 };
      rows.set(key, row);
    }
    row.count += 1;
    if (row.count > limit) {
      const retry = Math.max(1, Math.ceil((row.start + cfg.windowMs - now) / 1000));
      void reply.header('Retry-After', String(retry));
      throw Object.assign(new Error('rate limited'), { statusCode: 429 });
    }
  });
}
