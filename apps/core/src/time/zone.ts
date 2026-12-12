/** Pomocnicze funkcje stref czasowych. Zawsze z jawna strefa, nigdy ze strefy procesu. */

export interface LocalParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
const fmt = (tz: string): Intl.DateTimeFormat => {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    fmtCache.set(tz, f);
  }
  return f;
};

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function localParts(date: Date, tz: string): LocalParts {
  const out: Record<string, number> = {};
  for (const p of fmt(tz).formatToParts(date)) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return {
    year: out['year'] as number,
    month: out['month'] as number,
    day: out['day'] as number,
    hour: (out['hour'] as number) % 24,
    minute: out['minute'] as number,
    second: out['second'] as number,
  };
}

/** Przesuniecie strefy wzgledem UTC w ms w danej chwili (dodatnie na wschod). */
function offsetMs(date: Date, tz: string): number {
  const p = localParts(date, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - (date.getTime() - date.getUTCMilliseconds());
}

/** Chwila UTC dla czasu sciennego w strefie. Nieistniejacy czas (luka DST) przechodzi na pozniejszy. */
export function zonedToUtc(p: LocalParts, ms: number, tz: string): Date {
  const guess = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, ms);
  const o1 = offsetMs(new Date(guess), tz);
  const first = guess - o1;
  const o2 = offsetMs(new Date(first), tz);
  return new Date(o1 === o2 ? first : guess - o2);
}
