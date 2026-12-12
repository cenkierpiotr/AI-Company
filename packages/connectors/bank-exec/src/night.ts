/** Cisza nocna 19:00-06:55 liczona ZAWSZE w Europe/Warsaw, niezaleznie od TZ procesu (np. TZ=UTC). */
export const NIGHT_TZ = 'Europe/Warsaw';
export const NIGHT_START_MIN = 19 * 60;
export const NIGHT_END_MIN = 6 * 60 + 55;

export function warsawMinutes(now: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: NIGHT_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour')?.value);
  const m = Number(parts.find((p) => p.type === 'minute')?.value);
  return h * 60 + m;
}

/** true w oknie [19:00, 06:55) czasu warszawskiego. */
export function isNightWarsaw(now: Date): boolean {
  const cur = warsawMinutes(now);
  return cur >= NIGHT_START_MIN || cur < NIGHT_END_MIN;
}
