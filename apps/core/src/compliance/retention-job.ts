import type { Clock } from '@acos/contracts';
import type { Queryable } from '../safety/counter-store.js';
import { isQuietHours, type NightModeSettings } from '../settings/night-mode.js';
import { localParts } from '../time/zone.js';
import { runRetentionPurge, type Purger, type RetentionStore } from './retention.js';

// Okno dzienne uruchomienia (czas scienny w strefie ustawien), poza cisza nocna.
export const RETENTION_WINDOW_START_HOUR = 7;
export const RETENTION_WINDOW_END_HOUR = 18;

export type RetentionTick = 'done' | 'outside_window' | 'already_ran' | 'quiet_hours' | 'overlap' | 'error';

export interface RetentionJobDeps {
  clock: Clock;
  db: Queryable;
  store: RetentionStore;
  purger: Purger;
  settings: () => Promise<NightModeSettings>;
  onError?: (e: unknown) => void;
}

const pad = (n: number): string => String(n).padStart(2, '0');

export class RetentionJob {
  private running = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  constructor(private readonly d: RetentionJobDeps) {}

  async tick(): Promise<RetentionTick> {
    if (this.running) return 'overlap';
    this.running = true;
    try {
      const now = this.d.clock.now();
      const s = await this.d.settings();
      if (isQuietHours(now, s)) return 'quiet_hours';
      const p = localParts(now, s.tz);
      if (p.hour < RETENTION_WINDOW_START_HOUR || p.hour >= RETENTION_WINDOW_END_HOUR) return 'outside_window';
      const day = `${p.year}-${pad(p.month)}-${pad(p.day)}`;
      const claim = await this.d.db.query(
        `INSERT INTO retention_job_runs (run_date) VALUES ($1) ON CONFLICT DO NOTHING RETURNING run_date`,
        [day],
      );
      if (claim.rows.length === 0) return 'already_ran';
      try {
        const r = await runRetentionPurge({ clock: this.d.clock, store: this.d.store, purger: this.d.purger, settings: () => s });
        await this.d.db.query(`UPDATE retention_job_runs SET finished_at = now(), deleted = $2 WHERE run_date = $1`, [day, r.deleted]);
        return 'done';
      } catch (e) {
        await this.d.db.query(`DELETE FROM retention_job_runs WHERE run_date = $1 AND finished_at IS NULL`, [day]);
        throw e;
      }
    } catch (e) {
      (this.d.onError ?? ((): void => undefined))(e);
      return 'error';
    } finally {
      this.running = false;
    }
  }

  start(intervalMs = 15 * 60_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref();
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
