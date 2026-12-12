import { addWorkingTime } from '../time/timers.js';
import type { NightModeSettings } from '../settings/night-mode.js';

// OIC-T06: SLA kolejek dzialowych liczony w czasie roboczym (cisza nocna wstrzymuje zegar).

export const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type QueuePriority = (typeof PRIORITIES)[number];

/** Domyslne SLA w minutach, gdy kolejka nie ma wlasnej wartosci dla priorytetu. */
export const DEFAULT_SLA_MINUTES: Record<QueuePriority, number> = { low: 2880, normal: 960, high: 240, urgent: 60 };

export type SlaMap = Partial<Record<QueuePriority, number>>;

export const slaMinutesFor = (sla: SlaMap, p: QueuePriority): number => sla[p] ?? DEFAULT_SLA_MINUTES[p];

export function computeDueAt(createdAt: Date, minutes: number, night: NightModeSettings): Date {
  return addWorkingTime(createdAt, minutes * 60_000, night);
}
