import type { IntegrationMetrics } from '../../metrics/integration-metrics.js';
import { createFetchPartDownloader, createFetchTransport, createTokenEncryptor, fetchMfCertificate, KsefApiSource, KsefExportRunner, loadKsefConfig, SlidingWindowLimiter, type ExportSubjectType } from '@acos/ksef-read';
import type { Clock } from '@acos/contracts';
import type { Queryable } from '../../safety/counter-store.js';
import { DEFAULT_EXPORT_CONFIG, KsefExportLoop, KsefExportService, type KsefExportConfig, type KsefExportRunnerFactory } from './service.js';
import { PgKsefExportStore, type KsefExportStore } from './store.js';

type Env = Record<string, string | undefined>;
const SUBJECTS: readonly ExportSubjectType[] = ['Subject1', 'Subject2', 'Subject3', 'SubjectAuthorized'];

/** Tryb domyslnie WYLACZONY: tylko jawne KSEF_EXPORT_ENABLED=1 go wlacza. */
export const isKsefExportEnabled = (env: Env): boolean => env['KSEF_EXPORT_ENABLED'] === '1';

/** KSEF_EXPORT_SUBJECTS (lista po przecinku), KSEF_EXPORT_LOOKBACK_DAYS (1-3650), KSEF_EXPORT_MAX_TASKS_PER_RUN (1-100). Bledne wartosci = domyslne. */
export function parseKsefExportConfig(env: Env): KsefExportConfig {
  const subjects = (env['KSEF_EXPORT_SUBJECTS'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is ExportSubjectType => (SUBJECTS as readonly string[]).includes(s));
  const days = Number(env['KSEF_EXPORT_LOOKBACK_DAYS']);
  const maxTasks = Number(env['KSEF_EXPORT_MAX_TASKS_PER_RUN']);
  return {
    ...DEFAULT_EXPORT_CONFIG,
    ...(Number.isInteger(maxTasks) && maxTasks >= 1 && maxTasks <= 100 ? { maxTasksPerRun: maxTasks } : {}),
    ...(subjects.length ? { subjectTypes: [...new Set(subjects)] } : {}),
    ...(Number.isInteger(days) && days >= 1 && days <= 3650 ? { initialLookbackDays: days } : {}),
  };
}

export interface KsefExportWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  onError?: (e: unknown) => void;
  metrics?: IntegrationMetrics;
  /** Test: podmiana magazynu i wykonawcy. */
  store?: KsefExportStore;
  runner?: KsefExportRunnerFactory;
}

/** Zwraca undefined gdy tryb wylaczony (zero sieci, zero petli). Produkcyjny runner: KSeF z env (KSEF_ENV, KSEF_CONTEXT_NIP, KSEF_TOKEN). */
function parseCsv(raw: string | undefined): string[] | undefined {
  const v = (raw ?? '').split(',').map((x) => x.trim()).filter((x) => x.length > 0);
  return v.length > 0 ? v : undefined;
}

export function createKsefExport(w: KsefExportWiring): { service: KsefExportService; loop: KsefExportLoop } | undefined {
  if (!isKsefExportEnabled(w.env)) return undefined;
  const runner =
    w.runner ??
    (async () => {
      const cfg = loadKsefConfig(w.env);
      const transport = createFetchTransport(cfg.baseUrl);
      const api = new KsefApiSource({ transport, contextNip: cfg.contextNip, ksefToken: cfg.token, encrypt: await createTokenEncryptor(transport), now: () => w.clock.now() });
      const limiter = new SlidingWindowLimiter({ nowMs: () => w.clock.nowMs(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) });
      return new KsefExportRunner({
        api,
        limiter,
        mfPublic: await fetchMfCertificate(transport, 'SymmetricKeyEncryption'),
        download: createFetchPartDownloader(fetch, undefined, undefined, parseCsv(w.env['ACOS_KSEF_PART_HOSTS'])),
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      });
    });
  const service = new KsefExportService({
    clock: w.clock,
    store: w.store ?? new PgKsefExportStore(w.db),
    runner,
    config: parseKsefExportConfig(w.env),
    ...(w.onError ? { onError: w.onError } : {}),
    ...(w.metrics ? { metrics: w.metrics } : {}),
  });
  return { service, loop: new KsefExportLoop(w.clock, service, w.onError) };
}
