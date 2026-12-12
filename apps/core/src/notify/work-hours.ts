/** Godziny pracy osoby (art. 132 KP, prawo do odlaczenia). Zawsze z jawna strefa, nigdy ze strefy procesu. */
import { isValidTimeZone, localParts, zonedToUtc } from '../time/zone.js';

export interface WorkHours {
  enabled: boolean;
  start: string; // HH:MM
  end: string; // HH:MM, wylacznie
  tz: string;
  workdays: number[]; // ISO: 1 = poniedzialek ... 7 = niedziela
}

export const DEFAULT_WORK_HOURS: WorkHours = {
  enabled: true,
  start: '08:00',
  end: '16:00',
  tz: 'Europe/Warsaw',
  workdays: [1, 2, 3, 4, 5],
};

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const minutes = (s: string): number => {
  const m = HHMM.exec(s) as RegExpExecArray;
  return Number(m[1]) * 60 + Number(m[2]);
};

export function parseWorkHours(input: unknown): WorkHours {
  const o = input as Partial<WorkHours> | null;
  if (!o || typeof o !== 'object') throw new Error('work_hours: oczekiwano obiektu');
  if (typeof o.enabled !== 'boolean') throw new Error('work_hours.enabled: oczekiwano boolean');
  if (typeof o.start !== 'string' || !HHMM.test(o.start)) throw new Error('work_hours.start: format HH:MM');
  if (typeof o.end !== 'string' || !HHMM.test(o.end)) throw new Error('work_hours.end: format HH:MM');
  if (minutes(o.start) >= minutes(o.end)) throw new Error('work_hours: start musi byc przed end');
  if (typeof o.tz !== 'string' || !isValidTimeZone(o.tz)) throw new Error('work_hours.tz: nieznana strefa');
  const days = o.workdays;
  if (!Array.isArray(days) || days.length === 0 || !days.every((d) => Number.isInteger(d) && d >= 1 && d <= 7)) {
    throw new Error('work_hours.workdays: niepusta lista liczb 1-7');
  }
  return { enabled: o.enabled, start: o.start, end: o.end, tz: o.tz, workdays: [...new Set(days)].sort() };
}

const isoWeekday = (y: number, m: number, d: number): number => {
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return w === 0 ? 7 : w;
};

export function isWithinWorkHours(at: Date, wh: WorkHours): boolean {
  if (!wh.enabled) return true;
  const p = localParts(at, wh.tz);
  if (!wh.workdays.includes(isoWeekday(p.year, p.month, p.day))) return false;
  const cur = p.hour * 60 + p.minute;
  return cur >= minutes(wh.start) && cur < minutes(wh.end);
}

/** Najblizsza chwila >= at, w ktorej wolno powiadamiac (at, jesli juz wolno; inaczej start okna). */
export function nextWorkStart(at: Date, wh: WorkHours): Date {
  if (isWithinWorkHours(at, wh)) return at;
  const p = localParts(at, wh.tz);
  const sm = minutes(wh.start);
  for (let i = 0; i <= 8; i++) {
    const day = new Date(Date.UTC(p.year, p.month - 1, p.day + i));
    const y = day.getUTCFullYear();
    const m = day.getUTCMonth() + 1;
    const d = day.getUTCDate();
    if (!wh.workdays.includes(isoWeekday(y, m, d))) continue;
    const start = zonedToUtc({ year: y, month: m, day: d, hour: Math.floor(sm / 60), minute: sm % 60, second: 0 }, 0, wh.tz);
    if (start.getTime() > at.getTime()) return start;
  }
  throw new Error('work_hours: brak dnia roboczego w ciagu 8 dni');
}
