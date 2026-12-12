import { KsefApiError, MAX_WINDOW_MS, formatIsoUtc, planExports, type ExportResult, type ExportRunOptions, type ExportSubjectType } from '@acos/ksef-read';
import type { Clock } from '@acos/contracts';
import type { IntegrationMetrics } from '../../metrics/integration-metrics.js';
import { localParts } from '../../time/zone.js';
import { INGEST_WINDOW, IngestScheduler, type IngestTick } from '../ingest/scheduler.js';
import type { KsefExportStore, RunRecord, StoredInvoice } from './store.js';

const DAY = 86_400_000;
/** Uruchomienie starsze niz to uznajemy za porzucone (crash instancji), nie blokuje kolejnych. */
export const STALE_RUN_MS = 2 * 3_600_000;

export interface KsefExportConfig {
  subjectTypes: readonly ExportSubjectType[];
  /** Zakres przy pierwszym uruchomieniu (brak HWM), dni. */
  initialLookbackDays: number;
  /** Zakladka okien wzgledem HWM (KSeF utrwala faktury z opoznieniem), ms. */
  overlapMs: number;
  /**
   * Maks. liczba zadan eksportu (okno x typ podmiotu) na jedno uruchomienie. Domyslnie 5 (<= limit KSeF 20 eksportow/h, wiec minDurationMs = 0
   * i jeden bieg nie blokuje limitera na wiele godzin); reszta zakresu jest nadrabiana kolejnymi biegami (HWM).
   */
  maxTasksPerRun: number;
}

/** Zakres okna biegu: nie wiecej niz `maxTasksPerRun` zadan (min. jedno okno). Zwraca koniec okna w ms. */
export function capWindowTo(fromMs: number, nowMs: number, subjectCount: number, maxTasksPerRun: number): number {
  const windows = Math.max(1, Math.floor(maxTasksPerRun / Math.max(1, subjectCount)));
  return Math.min(nowMs, fromMs + windows * MAX_WINDOW_MS);
}

export const DEFAULT_EXPORT_CONFIG: KsefExportConfig = { subjectTypes: ['Subject2'], initialLookbackDays: 30, overlapMs: 3_600_000, maxTasksPerRun: 5 };

/** Czy `nowMs` miesci sie w oknie pracy 07:00-18:30 Europe/Warsaw (to samo kryterium co IngestScheduler). */
export function inWorkWindow(nowMs: number): boolean {
  const p = localParts(new Date(nowMs), INGEST_WINDOW.tz);
  const m = p.hour * 60 + p.minute;
  return m >= INGEST_WINDOW.startMinutes && m <= INGEST_WINDOW.endMinutes;
}

/** Kod bledu biegu przerwanego przed pierwszym oknem, bo skonczylo sie okno pracy. */
export const WINDOW_CLOSED = 'WINDOW_CLOSED';

/** Fabryka wykonawcy eksportu (np. pobiera certyfikat MF); wolana przy kazdym uruchomieniu. */
export type KsefExportRunnerFactory = () => Promise<{ run(plan: ReturnType<typeof planExports>, opts?: ExportRunOptions): Promise<ExportResult> }>;

export type KsefExportRunOutcome =
  | { kind: 'done'; run: RunRecord }
  | { kind: 'skipped'; reason: 'already_running' };

export interface KsefExportServiceDeps {
  clock: Clock;
  store: KsefExportStore;
  runner: KsefExportRunnerFactory;
  config?: KsefExportConfig;
  onError?: (e: unknown) => void;
  metrics?: IntegrationMetrics;
}

const errorCode = (e: unknown): string => (e instanceof KsefApiError ? String(e.actionable.code).replace(/[^A-Z0-9_]/g, '_').slice(0, 64) : 'EXPORT_FAILED');

const toStored = (r: ExportResult): StoredInvoice[] => {
  const meta = new Map(r.metadata.map((m) => [String(m['ksefNumber']), m]));
  return r.invoices.map((i) => {
    const m = meta.get(i.ksefNumber) ?? {};
    const ps = m['permanentStorageDate'];
    return { ksefNumber: i.ksefNumber, xml: i.xml, metadata: m, permanentStorageAt: typeof ps === 'string' && !Number.isNaN(Date.parse(ps)) ? ps : null };
  });
};

/** Przyrostowy eksport paczek KSeF: okno od HWM (z zakladka) do teraz, zapis idempotentny po numerze KSeF. */
export class KsefExportService {
  private running = false;
  private readonly cfg: KsefExportConfig;
  constructor(private readonly d: KsefExportServiceDeps) {
    this.cfg = d.config ?? DEFAULT_EXPORT_CONFIG;
  }

  get config(): KsefExportConfig {
    return this.cfg;
  }

  async runOnce(): Promise<KsefExportRunOutcome> {
    if (this.running) {
      this.d.metrics?.recordKsefRun('skipped', this.d.clock.nowMs());
      return { kind: 'skipped', reason: 'already_running' };
    }
    this.running = true;
    try {
      const now = this.d.clock.nowMs();
      if (await this.d.store.hasRunningSince(formatIsoUtc(now - STALE_RUN_MS))) {
        this.d.metrics?.recordKsefRun('skipped', now);
        return { kind: 'skipped', reason: 'already_running' };
      }
      const hwm = await this.d.store.lastSuccessfulTo();
      const fromMs = hwm === null ? now - this.cfg.initialLookbackDays * DAY : Math.min(Date.parse(hwm) - this.cfg.overlapMs, now - 1000);
      const windowFrom = formatIsoUtc(fromMs);
      const windowTo = formatIsoUtc(capWindowTo(fromMs, now, this.cfg.subjectTypes.length, this.cfg.maxTasksPerRun));
      const startedAt = formatIsoUtc(now);
      const id = await this.d.store.tryStartRun({ windowFrom, windowTo, subjects: [...this.cfg.subjectTypes], startedAt }, formatIsoUtc(now - STALE_RUN_MS));
      if (id === null) return { kind: 'skipped', reason: 'already_running' };
      let doneTo: string | null = null;
      let exports = 0;
      let fetched = 0;
      let imported = 0;
      let duplicates = 0;
      try {
        const plan = planExports({ from: windowFrom, to: windowTo, subjectTypes: this.cfg.subjectTypes });
        const runner = await this.d.runner();
        // Bieg idzie oknami (wszystkie podmioty okna naraz); guard konca okna pracy miedzy oknami.
        // Przerwany bieg konczy sie czysto: HWM (windowTo) = koniec ostatniego ukonczonego okna, reszte nadrobi kolejne okno pracy.
        const byWindow = new Map<string, typeof plan.tasks>();
        for (const t of plan.tasks) byWindow.set(t.from, [...(byWindow.get(t.from) ?? []), t]);
        for (const tasks of byWindow.values()) {
          if (!inWorkWindow(this.d.clock.nowMs())) break;
          const result = await runner.run({ tasks, minExportRequests: tasks.length, minDurationMs: 0 }, { shouldContinue: () => inWorkWindow(this.d.clock.nowMs()) });
          const saved = await this.d.store.saveInvoices(id, toStored(result), formatIsoUtc(this.d.clock.nowMs()));
          exports += result.exports;
          fetched += result.invoices.length;
          imported += saved.imported;
          duplicates += saved.duplicates;
          // Okno przerwane w srodku (koniec okna pracy): zapisane faktury zostaja, ale HWM nie przesuwa sie za to okno.
          if (result.interrupted) break;
          doneTo = tasks[0]?.to ?? doneTo;
        }
        const finishedAt = formatIsoUtc(this.d.clock.nowMs());
        if (doneTo === null) {
          this.d.metrics?.recordKsefRun('skipped', this.d.clock.nowMs());
          await this.d.store.finishRun(id, { status: 'failed', exports, fetched, imported, duplicates, errorCode: WINDOW_CLOSED, finishedAt });
        } else {
          await this.d.store.finishRun(id, { status: 'ok', exports, fetched, imported, duplicates, errorCode: null, finishedAt, ...(doneTo !== windowTo ? { windowTo: doneTo } : {}) });
          this.d.metrics?.recordKsefRun('ok', this.d.clock.nowMs());
        }
      } catch (e) {
        this.d.onError?.(e);
        this.d.metrics?.recordKsefRun('failed', this.d.clock.nowMs(), errorCode(e));
        const finishedAt = formatIsoUtc(this.d.clock.nowMs());
        if (doneTo !== null) {
          // Pozniejsze okno rzucilo blad: zachowaj postep ukonczonych okien (HWM = doneTo), blad zostaje w errorCode.
          await this.d.store.finishRun(id, { status: 'ok', exports, fetched, imported, duplicates, errorCode: errorCode(e), finishedAt, windowTo: doneTo });
        } else {
          await this.d.store.finishRun(id, { status: 'failed', exports, fetched, imported, duplicates, errorCode: errorCode(e), finishedAt });
        }
      }
      const run = await this.d.store.getRun(id);
      if (!run) throw new Error(`brak uruchomienia ${id}`);
      return { kind: 'done', run };
    } finally {
      this.running = false;
    }
  }

  async status(): Promise<{ lastSuccessfulTo: string | null; invoices: number; lastRun: RunRecord | null }> {
    const [lastSuccessfulTo, invoices, runs] = await Promise.all([this.d.store.lastSuccessfulTo(), this.d.store.invoiceCount(), this.d.store.recentRuns(1)]);
    return { lastSuccessfulTo, invoices, lastRun: runs[0] ?? null };
  }

  recentRuns(limit: number): Promise<RunRecord[]> {
    return this.d.store.recentRuns(limit);
  }
}

/** Petla co minute; faktyczny rytm i okno 07:00-18:30 Warszawa (cisza nocna) trzyma IngestScheduler. */
export class KsefExportLoop {
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly scheduler: IngestScheduler;
  constructor(
    clock: Clock,
    service: Pick<KsefExportService, 'runOnce'>,
    private readonly onError: (e: unknown) => void = () => undefined,
    private readonly tickMs = 60_000,
  ) {
    this.scheduler = new IngestScheduler(clock, async () => void (await service.runOnce()));
  }

  tick(): Promise<IngestTick> {
    return this.scheduler.tick();
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick().catch(this.onError), this.tickMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
