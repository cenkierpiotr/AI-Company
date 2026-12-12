const WARSAW = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Warsaw',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/**
 * Okno dzienne pollingu konektorow `in`: 07:00 wlacznie do 18:30 wylacznie, czas Europe/Warsaw
 * (cisza nocna 19:00-06:55 z zapasem). Strefa jawnie, niezalezna od TZ procesu.
 */
export function isWithinPollingWindow(at: Date): boolean {
  const parts = WARSAW.formatToParts(at);
  const h = Number(parts.find((p) => p.type === 'hour')?.value);
  const m = Number(parts.find((p) => p.type === 'minute')?.value);
  const minutes = h * 60 + m;
  return minutes >= 7 * 60 && minutes < 18 * 60 + 30;
}
