import { randomUUID } from 'node:crypto';
import { externalKey, runImport, type ErpAdapter, type ErpProviderId, type ImportReport, type RetryPolicy, type Clock as ErpClock, type Random } from '@acos/erp-adapter';
import { formatIsoUtc } from '@acos/ksef-read';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../../policy/engine.js';
import type { IntegrationMetrics } from '../../metrics/integration-metrics.js';
import { IngestScheduler, type IngestTick } from '../ingest/scheduler.js';
import type { ErpImportStore, ErpRunRecord, QuarantineCandidate, QuarantineRecord, QuarantineStatus } from './store.js';
import { refHash } from '../../audit/meta.js';

const DAY = 86_400_000;
/** Uruchomienie starsze niz to uznajemy za porzucone (crash instancji), nie blokuje kolejnych. */
export const STALE_RUN_MS = 2 * 3_600_000;
/** Agent (system) odpowiedzialny za import ERP; w audycie i pozycjach inboxu. */
export const ERP_IMPORT_AGENT_ID = '00000000-0000-4000-8000-000000000b05';
export const QUARANTINE_INBOX_TYPE = 'erp_import_quarantine';

export interface ErpImportConfig {
  /** Zakres przy pierwszym uruchomieniu (brak HWM), dni. */
  initialLookbackDays: number;
  /** Zakladka okna wzgledem HWM (ERP moze utrwalac zmiany z opoznieniem), ms. */
  overlapMs: number;
}

export const DEFAULT_ERP_IMPORT_CONFIG: ErpImportConfig = { initialLookbackDays: 30, overlapMs: 3_600_000 };

export type ErpImportRunOutcome =
  | { kind: 'done'; run: ErpRunRecord }
  | { kind: 'skipped'; reason: 'already_running' };

export interface ErpImportServiceDeps {
  clock: Clock;
  store: ErpImportStore;
  provider: ErpProviderId;
  /** Fabryka adaptera (rejestr ERP); wolana przy kazdym uruchomieniu. */
  adapter: () => Promise<ErpAdapter>;
  /** Zegar potoku (sleep backoffu); w testach ManualClock. */
  pipelineClock: ErpClock;
  random: Random;
  retry?: RetryPolicy;
  config?: ErpImportConfig;
  onError?: (e: unknown) => void;
  metrics?: IntegrationMetrics;
  /** Skrzynka decyzji: zadanie dla operatora przy nowo odlozonym rekordzie (brak = bez zadan). */
  inbox?: InboxSink;
  /** Audyt zdarzen kwarantanny (brak = bez audytu). */
  audit?: AuditSink;
}

const total = (r: { purchaseOrders: number; goodsReceipts: number }): number => r.purchaseOrders + r.goodsReceipts;

/** Przyrostowy import PO i PZ z ERP: okno od HWM (z zakladka) do teraz, zapis idempotentny po provider:kind:externalId. */
export class ErpImportService {
  private running = false;
  private readonly cfg: ErpImportConfig;
  constructor(private readonly d: ErpImportServiceDeps) {
    this.cfg = d.config ?? DEFAULT_ERP_IMPORT_CONFIG;
  }

  get config(): ErpImportConfig {
    return this.cfg;
  }

  async runOnce(): Promise<ErpImportRunOutcome> {
    if (this.running) return { kind: 'skipped', reason: 'already_running' };
    this.running = true;
    try {
      const now = this.d.clock.nowMs();
      const hwm = await this.d.store.lastSuccessfulStart(this.d.provider);
      const sinceMs = hwm === null ? now - this.cfg.initialLookbackDays * DAY : Math.min(Date.parse(hwm) - this.cfg.overlapMs, now - 1000);
      // Rekordy released przez operatora cofaja okno do biegu, w ktorym padly (dedup po kluczu pominie to, co juz zapisane).
      const released = await this.d.store.releasedSince(this.d.provider);
      const sinceEff = released === null ? sinceMs : Math.min(sinceMs, Date.parse(released));
      const since = formatIsoUtc(sinceEff);
      const startedAt = formatIsoUtc(now);
      const id = await this.d.store.tryStartRun({ provider: this.d.provider, since, startedAt }, formatIsoUtc(now - STALE_RUN_MS));
      if (id === null) return { kind: 'skipped', reason: 'already_running' };
      try {
        const adapter = await this.d.adapter();
        const report: ImportReport = await runImport(
          {
            provider: this.d.provider,
            adapter,
            store: this.d.store.keys(),
            sink: this.d.store.sink(id, this.d.provider, () => formatIsoUtc(this.d.clock.nowMs())),
            clock: this.d.pipelineClock,
            random: this.d.random,
            ...(this.d.retry ? { retry: this.d.retry } : {}),
          },
          since,
        );
        // ADR-0022 A: zly rekord (blad zapisu/parsowania jednego PO lub PZ) idzie do kwarantanny i nie blokuje HWM.
        // Bledy zrodla (fetch) i magazynu kluczy (m.in. claim innej instancji) nadal blokuja, bo nie dotycza jednego rekordu.
        const candidates: QuarantineCandidate[] = [];
        let blocking = 0;
        for (const f of report.failures) {
          if ((f.kind === 'purchase_order' || f.kind === 'goods_receipt') && f.externalId !== undefined) candidates.push({ externalKey: externalKey(this.d.provider, f.kind, f.externalId), kind: f.kind });
          else blocking++;
        }
        const uniq = [...new Map(candidates.map((c) => [c.externalKey, c])).values()];
        const fresh = await this.d.store.quarantine(uniq, { id, provider: this.d.provider, since }, formatIsoUtc(this.d.clock.nowMs()));
        const status: 'ok' | 'partial' | 'failed' = blocking === 0 ? 'ok' : report.status === 'ok' ? 'partial' : report.status;
        if (status === 'ok') await this.d.store.settleQuarantine(this.d.provider, formatIsoUtc(this.d.clock.nowMs()), startedAt);
        await this.d.store.finishRun(id, {
          status,
          fetched: total(report.fetched),
          imported: total(report.imported),
          duplicates: report.duplicates,
          failures: blocking,
          quarantined: uniq.length,
          retries: report.retries,
          errorCode: status === 'ok' ? null : status === 'partial' ? 'IMPORT_PARTIAL' : 'IMPORT_FAILED',
          finishedAt: formatIsoUtc(this.d.clock.nowMs()),
        });
        await this.notifyQuarantined(fresh, id);
        if (status === 'ok') this.d.metrics?.recordErpImport('ok', this.d.clock.nowMs());
        else this.d.metrics?.recordErpImport('failed', this.d.clock.nowMs(), status === 'partial' ? 'IMPORT_PARTIAL' : 'IMPORT_FAILED');
      } catch (e) {
        this.d.onError?.(e);
        this.d.metrics?.recordErpImport('failed', this.d.clock.nowMs(), 'IMPORT_FAILED');
        await this.d.store.finishRun(id, { status: 'failed', fetched: 0, imported: 0, duplicates: 0, failures: 0, quarantined: 0, retries: 0, errorCode: 'IMPORT_FAILED', finishedAt: formatIsoUtc(this.d.clock.nowMs()) });
      }
      const run = (await this.d.store.recentRuns(5)).find((r) => r.id === id);
      if (!run) throw new Error(`brak uruchomienia ${id}`);
      return { kind: 'done', run };
    } finally {
      this.running = false;
    }
  }

  /** Zadanie w skrzynce decyzji i audyt dla nowo odlozonych rekordow; blad powiadomienia nie psuje biegu (rekord i tak jest w kwarantannie). */
  private async notifyQuarantined(fresh: QuarantineRecord[], runId: string): Promise<void> {
    for (const q of fresh) {
      try {
        await this.d.audit?.append({
          actor: { kind: 'system', id: ERP_IMPORT_AGENT_ID },
          action: 'erp.import.quarantined',
          meta: { ref_hash: refHash(q.externalKey), provider: q.provider, kind: q.kind, attempts: q.attempts, run_id: runId },
        });
        await this.d.inbox?.enqueue({
          intentId: randomUUID(),
          agentId: ERP_IMPORT_AGENT_ID,
          type: QUARANTINE_INBOX_TYPE,
          requiresContentPreview: false,
          // Bez tresci rekordu i komunikatu bledu: tylko klucz, dostawca, rodzaj i liczba prob.
          payload: { reason: 'Rekord ERP odlozony do kwarantanny', code: 'ERP_RECORD_QUARANTINED', external_key: q.externalKey, provider: q.provider, kind: q.kind, attempts: q.attempts, run_id: runId },
          taint: 'internal',
        });
      } catch (e) {
        this.d.onError?.(e);
      }
    }
  }

  /** A2: zatwierdzenie = ponowna proba przy nastepnym biegu. false gdy rekordu brak lub nie czeka na decyzje. */
  releaseQuarantined(key: string, by: string): Promise<boolean> {
    return this.decide(key, 'release', by);
  }

  /** A2: odrzucenie = oznaczenie rekordu jako odrzuconego (bez ponownej proby i bez alertow). */
  rejectQuarantined(key: string, by: string): Promise<boolean> {
    return this.decide(key, 'reject', by);
  }

  private async decide(key: string, decision: 'release' | 'reject', by: string): Promise<boolean> {
    const rec = await this.d.store.decideQuarantine(key, decision, by, formatIsoUtc(this.d.clock.nowMs()));
    if (!rec) return false;
    await this.d.audit?.append({
      actor: { kind: 'human', id: by },
      action: decision === 'release' ? 'erp.quarantine.released' : 'erp.quarantine.rejected',
      meta: { ref_hash: refHash(rec.externalKey), provider: rec.provider, kind: rec.kind, attempts: rec.attempts },
    });
    return true;
  }

  listQuarantine(status: QuarantineStatus | undefined, limit: number): Promise<QuarantineRecord[]> {
    return this.d.store.listQuarantine(status, limit);
  }

  async status(): Promise<{ provider: ErpProviderId; lastSuccessfulStart: string | null; documents: number; quarantined: number; lastRun: ErpRunRecord | null }> {
    const [lastSuccessfulStart, documents, quarantined, runs] = await Promise.all([this.d.store.lastSuccessfulStart(this.d.provider), this.d.store.documentCount(), this.d.store.quarantineOpenCount(), this.d.store.recentRuns(1)]);
    return { provider: this.d.provider, lastSuccessfulStart, documents, quarantined, lastRun: runs[0] ?? null };
  }

  recentRuns(limit: number): Promise<ErpRunRecord[]> {
    return this.d.store.recentRuns(limit);
  }
}

/** Petla co minute; faktyczny rytm i okno 07:00-18:30 Warszawa (cisza nocna) trzyma IngestScheduler. */
export class ErpImportLoop {
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly scheduler: IngestScheduler;
  constructor(
    clock: Clock,
    service: Pick<ErpImportService, 'runOnce'>,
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
