import { localParts } from '../../time/zone.js';
import type { Clock } from '../../safety/counter-store.js';

export const INGEST_WINDOW = { tz: 'Europe/Warsaw', startMinutes: 7 * 60, endMinutes: 18 * 60 + 30, intervalMs: 30 * 60_000 } as const;
export type IngestTick = 'ran' | 'outside_window' | 'too_soon';

/** Polling KSeF: co 30 min, wylacznie 07:00-18:30 czasu warszawskiego (cisza nocna 19:00-06:55). */
export class IngestScheduler {
  private lastRun: number | null = null;
  constructor(
    private readonly clock: Clock,
    private readonly run: () => Promise<void>,
  ) {}

  async tick(): Promise<IngestTick> {
    const now = this.clock.now();
    const p = localParts(now, INGEST_WINDOW.tz);
    const m = p.hour * 60 + p.minute;
    if (m < INGEST_WINDOW.startMinutes || m > INGEST_WINDOW.endMinutes) return 'outside_window';
    if (this.lastRun !== null && now.getTime() - this.lastRun < INGEST_WINDOW.intervalMs) return 'too_soon';
    this.lastRun = now.getTime();
    await this.run();
    return 'ran';
  }
}
