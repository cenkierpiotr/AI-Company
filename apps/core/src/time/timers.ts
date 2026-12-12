import type { Clock } from '@acos/contracts';
import { isQuietHours, nextQuietTransition, type NightModeSettings } from '../settings/night-mode.js';
import { localParts, zonedToUtc } from './zone.js';

/** Czas roboczy (poza cisza nocna) w ms miedzy dwiema chwilami. */
export function workingMsBetween(from: Date, to: Date, s: NightModeSettings): number {
  let t = from.getTime();
  const end = to.getTime();
  let total = 0;
  while (t < end) {
    const cur = new Date(t);
    const tr = nextQuietTransition(cur, s);
    const segEnd = tr === null ? end : Math.min(tr.getTime(), end);
    if (!isQuietHours(cur, s)) total += segEnd - t;
    t = segEnd;
  }
  return total;
}

/** Chwila, w ktorej uplynie `durationMs` czasu roboczego liczac od `start`. */
export function addWorkingTime(start: Date, durationMs: number, s: NightModeSettings): Date {
  let t = start.getTime();
  let remaining = durationMs;
  for (;;) {
    const cur = new Date(t);
    const tr = nextQuietTransition(cur, s);
    if (isQuietHours(cur, s)) {
      if (tr === null) return new Date(t);
      t = tr.getTime();
      continue;
    }
    if (tr === null || tr.getTime() - t >= remaining) return new Date(t + remaining);
    remaining -= tr.getTime() - t;
    t = tr.getTime();
  }
}

/** Dodaje dni kalendarzowe zachowujac czas scienny w strefie (DST nie przesuwa terminu). */
export function addCalendarDays(start: Date, days: number, tz: string): Date {
  const p = localParts(start, tz);
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
  return zonedToUtc(
    { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: p.hour, minute: p.minute, second: p.second },
    start.getUTCMilliseconds(),
    tz,
  );
}

export interface FiredTimer {
  id: string;
  kind: 'active' | 'statutory';
  firedAt: Date;
}

type Entry =
  | { kind: 'active'; remainingMs: number; lastAt: Date }
  | { kind: 'statutory'; dueAt: Date };

/**
 * Silnik timerow na zegarze instancji.
 * active: licznik czasu roboczego, wstrzymany w ciszy nocnej (ustawienia czytane przy kazdym poll).
 * statutory: staly termin, odpala dokladnie w terminie takze w nocy.
 */
export class TimerEngine {
  private readonly timers = new Map<string, Entry>();
  constructor(
    private readonly clock: Clock,
    private readonly settings: () => NightModeSettings,
  ) {}

  scheduleActive(id: string, durationMs: number): void {
    this.timers.set(id, { kind: 'active', remainingMs: durationMs, lastAt: this.clock.now() });
  }

  scheduleStatutory(id: string, dueAt: Date): void {
    this.timers.set(id, { kind: 'statutory', dueAt });
  }

  scheduleStatutoryDays(id: string, days: number, tz: string): Date {
    const dueAt = addCalendarDays(this.clock.now(), days, tz);
    this.scheduleStatutory(id, dueAt);
    return dueAt;
  }

  cancel(id: string): void {
    this.timers.delete(id);
  }

  /** Zwraca timery, ktore uplynely do `now`, i usuwa je z silnika. */
  poll(): FiredTimer[] {
    const now = this.clock.now();
    const s = this.settings();
    const fired: FiredTimer[] = [];
    for (const [id, e] of this.timers) {
      if (e.kind === 'statutory') {
        if (now.getTime() >= e.dueAt.getTime()) {
          fired.push({ id, kind: 'statutory', firedAt: new Date(e.dueAt) });
          this.timers.delete(id);
        }
        continue;
      }
      e.remainingMs -= workingMsBetween(e.lastAt, now, s);
      e.lastAt = now;
      if (e.remainingMs <= 0) {
        fired.push({ id, kind: 'active', firedAt: now });
        this.timers.delete(id);
      }
    }
    return fired;
  }
}
