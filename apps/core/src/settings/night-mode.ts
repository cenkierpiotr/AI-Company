import { isValidTimeZone, localParts } from '../time/zone.js';

export interface NightModeSettings {
  enabled: boolean;
  start: string; // HH:MM
  end: string; // HH:MM
  tz: string;
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const toMin = (s: string): number => {
  const m = HHMM.exec(s);
  if (!m) throw new Error(`Zly format godziny (oczekiwano HH:MM): ${s}`);
  return Number(m[1]) * 60 + Number(m[2]);
};

/** Parsuje wartosc `instance_settings.night_mode`; blad przy niepoprawnych danych. */
export function parseNightMode(value: unknown): NightModeSettings {
  if (typeof value !== 'object' || value === null) throw new Error('night_mode: oczekiwano obiektu');
  const v = value as Record<string, unknown>;
  if (typeof v['enabled'] !== 'boolean') throw new Error('night_mode.enabled: oczekiwano boolean');
  if (typeof v['start'] !== 'string' || typeof v['end'] !== 'string') throw new Error('night_mode: start i end musza byc tekstem');
  toMin(v['start']);
  toMin(v['end']);
  if (typeof v['tz'] !== 'string' || !isValidTimeZone(v['tz'])) throw new Error('night_mode.tz: nieznana strefa czasowa');
  return { enabled: v['enabled'], start: v['start'], end: v['end'], tz: v['tz'] };
}

/** Cisza nocna: okno [start, end) liczone zawsze w strefie z ustawien, nigdy w strefie procesu. */
export function isQuietHours(now: Date, s: NightModeSettings): boolean {
  if (!s.enabled) return false;
  const p = localParts(now, s.tz);
  const cur = p.hour * 60 + p.minute;
  const a = toMin(s.start);
  const b = toMin(s.end);
  if (a === b) return false;
  return a < b ? cur >= a && cur < b : cur >= a || cur < b;
}

const MIN = 60_000;
const floorMinute = (d: Date): number => Math.floor(d.getTime() / MIN) * MIN;
const MAX_STEPS = 24 * 60 + 130;

/** Minuty do najblizszej granicy okna (start lub end) liczone po czasie sciennym, min. 1. */
function minutesToBoundary(now: Date, s: NightModeSettings): number {
  const p = localParts(now, s.tz);
  const cur = p.hour * 60 + p.minute;
  const d = (target: number): number => ((target - cur + 1440) % 1440) || 1440;
  return Math.min(d(toMin(s.start)), d(toMin(s.end)));
}

/** Najblizsza chwila (od pelnej minuty), w ktorej zmienia sie stan ciszy; null gdy brak zmiany. */
export function nextQuietTransition(now: Date, s: NightModeSettings): Date | null {
  if (!s.enabled) return null;
  const state = isQuietHours(now, s);
  let t = floorMinute(now);
  // Skok blisko granicy; zapas 61 min chroni przed przeskokiem przez zmiane czasu (DST = 60 min).
  t += Math.max(minutesToBoundary(now, s) - 61, 0) * MIN;
  for (let i = 0; i < MAX_STEPS; i++) {
    t += MIN;
    if (isQuietHours(new Date(t), s) !== state) return new Date(t);
  }
  return null;
}

/** Koniec biezacej ciszy nocnej; null gdy teraz nie jest cisza. */
export function quietEnd(now: Date, s: NightModeSettings): Date | null {
  return isQuietHours(now, s) ? nextQuietTransition(now, s) : null;
}
