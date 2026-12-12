import type { AuditSink, Clock } from '@acos/contracts';
import type { KillSwitchService } from '../safety/kill-switch.js';
import { localParts } from '../time/zone.js';
import type { CampaignJobResult } from './campaign.js';

/** Cisza nocna: 19:00 (wlacznie) do 06:55 (wylacznie), Europe/Warsaw. */
export const CAMPAIGN_QUIET = { tz: 'Europe/Warsaw', startMinutes: 19 * 60, endMinutes: 6 * 60 + 55 } as const;

export function isQuietHours(now: Date): boolean {
  const p = localParts(now, CAMPAIGN_QUIET.tz);
  const mins = p.hour * 60 + p.minute;
  return mins >= CAMPAIGN_QUIET.startMinutes || mins < CAMPAIGN_QUIET.endMinutes;
}

export type TickOutcome =
  | 'skipped_overlap'
  | 'skipped_quiet_hours'
  | 'skipped_kill_switch'
  | 'skipped_outside_window'
  | 'done'
  | 'error';

export interface IntervalHandle {
  unref: () => void;
}

export interface CampaignSchedulerDeps {
  clock: Clock;
  killSwitch: Pick<KillSwitchService, 'isHalted'>;
  audit: AuditSink;
  runJob: () => Promise<CampaignJobResult>;
  /** Interwal miedzy uruchomieniami, minimum 60000 ms. */
  intervalMs: number;
  /** Domyslnie true: bez uruchomien w ciszy nocnej. */
  quietHours?: boolean;
  actorId?: string;
  onError?: (e: unknown) => void;
  setIntervalFn?: (fn: () => void, ms: number) => IntervalHandle;
  clearIntervalFn?: (handle: IntervalHandle) => void;
}

export const CAMPAIGN_SCHEDULER_ACTOR = '00000000-0000-4000-8000-000000000a02';
export const MIN_CAMPAIGN_INTERVAL_MS = 60_000;

export class CampaignScheduler {
  private readonly quietHours: boolean;
  private readonly actorId: string;
  private readonly onError: (e: unknown) => void;
  private readonly setIntervalFn: (fn: () => void, ms: number) => IntervalHandle;
  private readonly clearIntervalFn: (h: IntervalHandle) => void;
  private running = false;
  private killSwitchAudited = false;

  constructor(private readonly deps: CampaignSchedulerDeps) {
    if (!(deps.intervalMs >= MIN_CAMPAIGN_INTERVAL_MS)) {
      throw new Error(`intervalMs musi byc >= ${MIN_CAMPAIGN_INTERVAL_MS}`);
    }
    this.quietHours = deps.quietHours ?? true;
    this.actorId = deps.actorId ?? CAMPAIGN_SCHEDULER_ACTOR;
    this.onError = deps.onError ?? ((): void => undefined);
    this.setIntervalFn =
      deps.setIntervalFn ??
      ((fn, ms): IntervalHandle => {
        const id = setInterval(fn, ms);
        return { unref: (): void => void id.unref() };
      });
    this.clearIntervalFn =
      deps.clearIntervalFn ?? ((h): void => clearInterval(h as unknown as ReturnType<typeof setInterval>));
  }

  private async safeAudit(action: string, meta: Record<string, unknown>): Promise<void> {
    try {
      await this.deps.audit.append({ actor: { kind: 'system', id: this.actorId }, action, meta });
    } catch (e) {
      this.onError(e);
    }
  }

  async tick(): Promise<TickOutcome> {
    if (this.running) return 'skipped_overlap';
    this.running = true;
    try {
      if (this.quietHours && isQuietHours(this.deps.clock.now())) return 'skipped_quiet_hours';

      const halt = await this.deps.killSwitch.isHalted({});
      if (halt !== null) {
        if (!this.killSwitchAudited) {
          this.killSwitchAudited = true;
          await this.safeAudit('quarantine.campaign.skipped', {
            trigger: 'schedule',
            result: 'skipped',
            reason_code: 'kill_switch',
          });
        }
        return 'skipped_kill_switch';
      }
      this.killSwitchAudited = false;

      const t0 = this.deps.clock.nowMs();
      let result: CampaignJobResult;
      try {
        result = await this.deps.runJob();
      } catch (e) {
        await this.safeAudit('quarantine.campaign.run', { trigger: 'schedule', result: 'error', reason_code: 'job_failed' });
        this.onError(e);
        return 'error';
      }
      if (result.status === 'skipped_outside_window') return 'skipped_outside_window';
      await this.safeAudit('quarantine.campaign.run', {
        trigger: 'schedule',
        result: result.green ? 'green' : 'red',
        count: result.report.violations,
        attempts: result.report.total,
        duration_ms: this.deps.clock.nowMs() - t0,
      });
      return 'done';
    } finally {
      this.running = false;
    }
  }

  /** Pierwszy tick dopiero po intervalMs. Zwraca funkcje zatrzymujaca. */
  start(): () => void {
    const handle = this.setIntervalFn(() => {
      this.tick().catch((e: unknown) => this.onError(e));
    }, this.deps.intervalMs);
    handle.unref();
    return () => this.clearIntervalFn(handle);
  }
}
