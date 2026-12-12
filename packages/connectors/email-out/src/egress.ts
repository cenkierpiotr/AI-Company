// M4-T03: egress e-mail wstrzymany w ciszy nocnej (19:00-06:55 Europe/Warsaw).
// Strefa liczona jawnie przez Intl (nigdy TZ procesu), wiec proces z TZ=UTC zachowuje sie tak samo,
// a przejscia czasu letniego/zimowego sa obslugiwane przez baze stref.

export interface EgressWindow {
  enabled: boolean;
  /** Poczatek ciszy (wlacznie), HH:MM w strefie `tz`. */
  start: string;
  /** Koniec ciszy (wylacznie), HH:MM w strefie `tz`; wysylka rusza od tej godziny. */
  end: string;
  tz: string;
}

export const DEFAULT_EGRESS_WINDOW: EgressWindow = {
  enabled: true,
  start: '19:00',
  end: '07:00',
  tz: 'Europe/Warsaw',
};

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

function toMin(hhmm: string, field: string): number {
  const m = HHMM.exec(hhmm);
  if (!m) throw new Error(`egress.${field}: oczekiwano HH:MM`);
  return Number(m[1]) * 60 + Number(m[2]);
}

function localParts(now: Date, tz: string): { hour: number; minute: number; date: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? '';
  return {
    hour: Number(get('hour')),
    minute: Number(get('minute')),
    date: `${get('year')}-${get('month')}-${get('day')}`,
  };
}

/** Czy wysylka jest teraz dozwolona; cisza nocna to okno [start, end) w strefie ustawien. */
export function isEgressOpen(now: Date, w: EgressWindow = DEFAULT_EGRESS_WINDOW): boolean {
  if (!w.enabled) return true;
  const p = localParts(now, w.tz);
  const cur = p.hour * 60 + p.minute;
  const a = toMin(w.start, 'start');
  const b = toMin(w.end, 'end');
  if (a === b) return true;
  const quiet = a < b ? cur >= a && cur < b : cur >= a || cur < b;
  return !quiet;
}

/** Klucz dnia w strefie ustawien (granica licznikow dobowych niezalezna od strefy procesu). */
export function dayKey(now: Date, tz: string = DEFAULT_EGRESS_WINDOW.tz): string {
  return localParts(now, tz).date;
}
