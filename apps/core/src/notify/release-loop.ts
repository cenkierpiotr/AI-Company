import type { Clock } from '@acos/contracts';
import { localParts } from '../time/zone.js';

// Okno dzienne zwalniania kolejki powiadomien (czas scienny Europe/Warsaw), poza cisza nocna 19:00-06:55.
export const RELEASE_WINDOW_START_MIN = 7 * 60;
export const RELEASE_WINDOW_END_MIN = 18 * 60 + 30;
export const RELEASE_TZ = 'Europe/Warsaw';

export type ReleaseTick = 'released' | 'outside_window' | 'overlap' | 'error';

export interface ReleaseLoopDeps {
  clock: Clock;
  dispatcher: { releaseDue(): Promise<{ released: number; failed: number }> };
  onError?: (e: unknown) => void;
}

export function isInReleaseWindow(at: Date): boolean {
  const p = localParts(at, RELEASE_TZ);
  const cur = p.hour * 60 + p.minute;
  return cur >= RELEASE_WINDOW_START_MIN && cur < RELEASE_WINDOW_END_MIN;
}

/** Cykliczne zwalnianie wpisow kolejki powiadomien, tylko w oknie dziennym 07:00-18:30. */
export class NotificationReleaseLoop {
  private running = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  constructor(private readonly d: ReleaseLoopDeps) {}

  async tick(): Promise<ReleaseTick> {
    if (this.running) return 'overlap';
    if (!isInReleaseWindow(this.d.clock.now())) return 'outside_window';
    this.running = true;
    try {
      await this.d.dispatcher.releaseDue();
      return 'released';
    } catch (e) {
      (this.d.onError ?? ((): void => undefined))(e);
      return 'error';
    } finally {
      this.running = false;
    }
  }

  start(intervalMs = 60_000): void {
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
