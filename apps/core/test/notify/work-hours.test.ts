import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_WORK_HOURS, isWithinWorkHours, nextWorkStart, parseWorkHours } from '../../src/notify/work-hours.js';

const wh = DEFAULT_WORK_HOURS; // 08:00-16:00 Europe/Warsaw, pon-pt
const z = (s: string): Date => new Date(s);
const origTz = process.env['TZ'];
afterEach(() => {
  if (origTz === undefined) delete process.env['TZ'];
  else process.env['TZ'] = origTz;
});

describe('isWithinWorkHours', () => {
  it('okno [08:00, 16:00) w Europe/Warsaw w dzien roboczy', () => {
    expect(isWithinWorkHours(z('2026-12-01T06:59:00Z'), wh)).toBe(false); // wt 07:59
    expect(isWithinWorkHours(z('2026-12-01T07:00:00Z'), wh)).toBe(true); // wt 08:00
    expect(isWithinWorkHours(z('2026-12-01T14:59:00Z'), wh)).toBe(true); // 15:59
    expect(isWithinWorkHours(z('2026-12-01T15:00:00Z'), wh)).toBe(false); // 16:00
  });
  it('weekend poza godzinami pracy', () => {
    expect(isWithinWorkHours(z('2026-12-05T10:00:00Z'), wh)).toBe(false); // sobota
  });
  it('wynik niezalezny od TZ procesu', () => {
    const t = z('2026-12-01T21:00:00Z'); // wt 22:00 w Warszawie
    process.env['TZ'] = 'UTC';
    const a = isWithinWorkHours(t, wh);
    process.env['TZ'] = 'Asia/Tokyo';
    expect(isWithinWorkHours(t, wh)).toBe(a);
    expect(a).toBe(false);
  });
  it('wylaczone godziny pracy oznaczaja brak ograniczen', () => {
    expect(isWithinWorkHours(z('2026-12-05T21:00:00Z'), { ...wh, enabled: false })).toBe(true);
  });
});

describe('nextWorkStart', () => {
  it('wieczor dnia roboczego: nastepny dzien 08:00', () => {
    expect(nextWorkStart(z('2026-11-30T21:00:00Z'), wh).toISOString()).toBe('2026-12-01T07:00:00.000Z');
  });
  it('wczesny ranek: ten sam dzien 08:00', () => {
    expect(nextWorkStart(z('2026-12-01T05:00:00Z'), wh).toISOString()).toBe('2026-12-01T07:00:00.000Z');
  });
  it('piatek wieczor: poniedzialek 08:00', () => {
    expect(nextWorkStart(z('2026-12-04T21:00:00Z'), wh).toISOString()).toBe('2026-12-07T07:00:00.000Z');
  });
  it('DST wiosna (2027-03-28): pt 22:00 CET -> pon 08:00 CEST', () => {
    expect(nextWorkStart(z('2027-03-26T21:00:00Z'), wh).toISOString()).toBe('2027-03-29T06:00:00.000Z');
  });
  it('DST jesien (2027-10-31): pt 22:00 CEST -> pon 08:00 CET', () => {
    expect(nextWorkStart(z('2027-10-29T20:00:00Z'), wh).toISOString()).toBe('2027-11-01T07:00:00.000Z');
  });
  it('w godzinach pracy zwraca biezaca chwile', () => {
    const t = z('2026-12-01T10:00:00Z');
    expect(nextWorkStart(t, wh).getTime()).toBe(t.getTime());
  });
});

describe('parseWorkHours', () => {
  it('przyjmuje poprawny obiekt', () => {
    expect(parseWorkHours({ enabled: true, start: '09:00', end: '17:00', tz: 'Europe/Warsaw', workdays: [1, 2, 3] }).workdays).toEqual([1, 2, 3]);
  });
  it('odrzuca zly format, strefe i dni', () => {
    expect(() => parseWorkHours({ ...wh, start: '8:00' })).toThrow();
    expect(() => parseWorkHours({ ...wh, tz: 'Mars/Base' })).toThrow();
    expect(() => parseWorkHours({ ...wh, workdays: [0] })).toThrow();
    expect(() => parseWorkHours({ ...wh, workdays: [] })).toThrow();
    expect(() => parseWorkHours({ ...wh, start: '16:00', end: '08:00' })).toThrow();
  });
});
