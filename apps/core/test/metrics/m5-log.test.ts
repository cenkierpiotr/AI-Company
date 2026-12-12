import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyM5Log } from '../../src/metrics/m5-log.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

describe('verifyM5Log', () => {
  it('pusty dziennik (jak realny plik): 0 dni, niedowiedziony', () => {
    const r = verifyM5Log(fixture('m5-log-empty.md'));
    expect(r.longestStreak).toBe(0);
    expect(r.proven).toBe(false);
  });
  it('14 kolejnych dni (przez granice miesiaca i roku): dowod', () => {
    const r = verifyM5Log(fixture('m5-log-14days.md'));
    expect(r.longestStreak).toBe(14);
    expect(r.proven).toBe(true);
  });
  it('luka w serii: 14 dat, ale najdluzsza seria krotsza: brak dowodu', () => {
    const r = verifyM5Log(fixture('m5-log-gap.md'));
    expect(r.dates).toHaveLength(14);
    expect(r.longestStreak).toBe(7);
    expect(r.proven).toBe(false);
  });
  it('duplikaty dat nie zwiekszaja serii, niepoprawne daty sa liczone', () => {
    const md = ['| 2026-12-01 | S1 | ok | |', '| 2026-12-01 | S2 | ok | |', '| 2026-02-31 | S1 | ok | |', '| 2026-12-02 | S1 | ok | |'].join('\n');
    const r = verifyM5Log(md);
    expect(r.longestStreak).toBe(2);
    expect(r.invalidRows).toBe(1);
  });
});

describe('verifyM5Log: odrzucone wpisy', () => {
  const rows = (dates: string[], cells = 'S1 | ok | -') => dates.map((d) => `| ${d} | ${cells} |`).join('\n');
  const days = Array.from({ length: 14 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
  it('wpisy z przyszlosci (wypelniony z gory kalendarz) nie sa dowodem', () => {
    const r = verifyM5Log(rows(days), 14, '2026-12-05');
    expect(r.proven).toBe(false);
    expect(r.longestStreak).toBe(5);
    expect(r.rejectedRows).toBe(9);
  });
  it('bez parametru today zachowanie jak dotad', () => {
    expect(verifyM5Log(rows(days), 14).proven).toBe(true);
  });
  it('puste komorki scenariusza lub wyniku nie liczą sie jako wpis', () => {
    const r = verifyM5Log(rows(days, ' |  | '), 14, '2026-12-31');
    expect(r.proven).toBe(false);
    expect(r.rejectedRows).toBe(14);
  });
  it('dzien dzisiejszy liczy sie (granica wlacznie)', () => {
    expect(verifyM5Log(rows(days), 14, '2026-12-14').proven).toBe(true);
  });
});
