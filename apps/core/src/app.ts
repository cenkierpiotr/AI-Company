import { createError, toHttp } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { registerCors, registerRateLimit, type CorsOptions, type RateLimitConfig } from './http/security.js';
import { registerHttpMetrics, type CoreMetrics } from './metrics/core-metrics.js';
import { registerHttpTracing } from './telemetry/instrument.js';

export type Check = () => Promise<void>;
export interface HealthChecks {
  postgres: Check;
  nats: Check;
}

async function run(check: Check): Promise<'ok' | 'fail'> {
  try {
    await check();
    return 'ok';
  } catch {
    return 'fail';
  }
}

export type TrustProxySetting = boolean | string[];

/**
 * F-34: ACOS_TRUST_PROXY. Domyslnie (brak/0/false) naglowkom X-Forwarded-* nie ufamy, a req.ip to adres gniazda.
 * `true` = ufaj wszystkim (tylko gdy rdzen jest osiagalny wylacznie przez proxy); zalecana lista adresow/CIDR
 * zaufanych proxy rozdzielona przecinkami. Sama liczba hopow jest odrzucana (Fastify w tym wariancie ufa wtedy nikomu).
 */
export function parseTrustProxy(raw: string | undefined): TrustProxySetting {
  const v = (raw ?? '').trim();
  if (v === '' || v === '0' || v.toLowerCase() === 'false') return false;
  if (v.toLowerCase() === 'true') return true;
  if (/^\d+$/.test(v)) throw new Error('ACOS_TRUST_PROXY: podaj liste adresow/CIDR proxy, true lub 0 (liczba hopow nieobslugiwana).');
  return v.split(',').map((x) => x.trim()).filter((x) => x.length > 0);
}

export const DEFAULT_BODY_LIMIT = 1024 * 1024;

export function buildApp(opts: {
  checks: HealthChecks;
  register?: (app: FastifyInstance) => void;
  trustProxy?: TrustProxySetting;
  bodyLimit?: number;
  /** W3: dozwolone originy CORS (domyslnie pusta lista = brak zgody dla obcych originow). */
  cors?: CorsOptions;
  /** W3: rate limit; brak = wylaczony (index.ts zawsze ustawia z env). */
  rateLimit?: RateLimitConfig;
  /** Metryki HTTP rdzenia (licznik i histogram per szablon trasy); brak = nie zbieramy. */
  httpMetrics?: CoreMetrics;
}): FastifyInstance {
  // H-04: jawny limit body (domyslnie 1 MiB); trasy z wiekszymi ladunkami (podpis PDF) ustawiaja wlasny bodyLimit.
  const app = Fastify({ logger: false, trustProxy: opts.trustProxy ?? false, bodyLimit: opts.bodyLimit ?? DEFAULT_BODY_LIMIT });
  // Audyt F-04: domyslny handler Fastify zwraca err.message (np. blad Postgresa z nazwami tabel i kolumn).
  // Klientowi oddajemy tylko generyczny Actionable Error; szczegoly nie opuszczaja procesu.
  app.setErrorHandler((err: { statusCode?: number }, _req, reply) => {
    const cid = randomUUID();
    const status = typeof err.statusCode === 'number' ? err.statusCode : 500;
    const e =
      status === 429
        ? createError({ code: 'RATE_LIMITED', message: 'Zbyt wiele żądań.', correlation_id: cid })
        : status >= 400 && status < 500
          ? createError({ code: 'VALIDATION_FAILED', message: 'Niepoprawne żądanie.', correlation_id: cid })
          : createError({ code: 'INTERNAL', message: 'Błąd wewnętrzny serwera.', correlation_id: cid });
    const h = toHttp(e);
    const code = e.code === 'RATE_LIMITED' || e.code === 'VALIDATION_FAILED' ? status : h.status;
    return reply.code(code).headers(h.headers).send(h.body);
  });
  registerHttpTracing(app);
  if (opts.httpMetrics) registerHttpMetrics(app, opts.httpMetrics);
  app.get('/healthz', async (_req, reply) => {
    const [postgres, nats] = await Promise.all([run(opts.checks.postgres), run(opts.checks.nats)]);
    const healthy = postgres === 'ok' && nats === 'ok';
    return reply.code(healthy ? 200 : 503).send({ status: healthy ? 'ok' : 'degraded', postgres, nats });
  });
  registerCors(app, opts.cors ?? { origins: [] });
  if (opts.rateLimit) registerRateLimit(app, opts.rateLimit);
  opts.register?.(app);
  return app;
}
