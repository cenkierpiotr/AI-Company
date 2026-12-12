import { createErpAdapter, erpConfigFromEnv, rateLimitedFetch, RateLimiterRegistry, systemClock, type Clock as ErpClock, type ErpAdapter, type FetchLike, type Random } from '@acos/erp-adapter';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../../policy/engine.js';
import type { IntegrationMetrics } from '../../metrics/integration-metrics.js';
import type { Queryable } from '../../safety/counter-store.js';
import { createDnsGuardedFetch, erpSsrfPolicy, isErpSsrfCheckEnabled } from '../../safety/ssrf-fetch.js';
import { DEFAULT_ERP_IMPORT_CONFIG, ErpImportLoop, ErpImportService, type ErpImportConfig } from './service.js';
import { PgErpImportStore, type ErpImportStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Tryb domyslnie WYLACZONY: tylko jawne ERP_IMPORT_ENABLED=1 go wlacza. */
export const isErpImportEnabled = (env: Env): boolean => env['ERP_IMPORT_ENABLED'] === '1';

/** ERP_IMPORT_LOOKBACK_DAYS (1-3650). Bledne wartosci = domyslne. */
export function parseErpImportConfig(env: Env): ErpImportConfig {
  const days = Number(env['ERP_IMPORT_LOOKBACK_DAYS']);
  return { ...DEFAULT_ERP_IMPORT_CONFIG, ...(Number.isInteger(days) && days >= 1 && days <= 3650 ? { initialLookbackDays: days } : {}) };
}

export interface ErpImportWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  onError?: (e: unknown) => void;
  metrics?: IntegrationMetrics;
  /** Skrzynka decyzji i audyt dla kwarantanny (ADR-0022). */
  inbox?: InboxSink;
  audit?: AuditSink;
  /** Test: podmiana magazynu, adaptera, zegara potoku i losowosci. */
  store?: ErpImportStore;
  adapter?: () => Promise<ErpAdapter>;
  pipelineClock?: ErpClock;
  random?: Random;
}

/** Zwraca undefined gdy tryb wylaczony (zero sieci, zero petli). Dostawca: ERP_PROVIDER, sekrety tylko z env (rejestr ERP). */
export function createErpImport(w: ErpImportWiring): { service: ErpImportService; loop: ErpImportLoop } | undefined {
  if (!isErpImportEnabled(w.env)) return undefined;
  const config = erpConfigFromEnv(w.env);
  const pipelineClock = w.pipelineClock ?? systemClock;
  const adapter =
    w.adapter ??
    (async () => {
      // SSRF: z ACOS_ERP_SSRF_DNS_CHECK=1 host jest rozwiazywany, adresy walidowane, polaczenie przypiete (domyslnie wylaczone).
      const inner: FetchLike = isErpSsrfCheckEnabled(w.env) ? createDnsGuardedFetch({ policy: erpSsrfPolicy(w.env) }) : (url, init) => fetch(url, init);
      const limiter = new RateLimiterRegistry(pipelineClock).for(config.provider);
      return createErpAdapter({ config, env: w.env, fetch: rateLimitedFetch(inner, limiter) });
    });
  const service = new ErpImportService({
    clock: w.clock,
    store: w.store ?? new PgErpImportStore(w.db),
    provider: config.provider,
    adapter,
    pipelineClock,
    random: w.random ?? Math.random,
    config: parseErpImportConfig(w.env),
    ...(w.onError ? { onError: w.onError } : {}),
    ...(w.metrics ? { metrics: w.metrics } : {}),
    ...(w.inbox ? { inbox: w.inbox } : {}),
    ...(w.audit ? { audit: w.audit } : {}),
  });
  return { service, loop: new ErpImportLoop(w.clock, service, w.onError) };
}
