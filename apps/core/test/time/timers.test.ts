import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { TimerEngine, addCalendarDays, addWorkingTime, workingMsBetween } from '../../src/time/timers.js';
import type { NightModeSettings } from '../../src/settings/night-mode.js';

const on: NightModeSettings = { enabled: true, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' };
const H = 3_600_000;
const M = 60_000;

describe('workingMsBetween / addWorkingTime', () => {
  it('pomija cisze nocna', () => {
    const a = new Date('2026-06-01T15:00:00Z'); // 17:00 Warsaw
    const b = new Date('2026-06-02T08:00:00Z'); // 10:00 Warsaw
    // 17:00-19:00 (2h) + 06:55-10:00 (3h05m)
    expect(workingMsBetween(a, b, on)).toBe(2 * H + 3 * H + 5 * M);
  });
  it('addWorkingTime przeskakuje cisze', () => {
    const start = new Date('2026-06-01T08:00:00Z'); // 10:00
    expect(addWorkingTime(start, 20 * H, on).toISOString()).toBe('2026-06-02T15:55:00.000Z'); // 17:55
  });
  it('bez ciszy to zwykle dodawanie', () => {
    const start = new Date('2026-06-01T08:00:00Z');
    expect(addWorkingTime(start, 5 * H, { ...on, enabled: false }).getTime()).toBe(start.getTime() + 5 * H);
  });
});

describe('addCalendarDays (DST)', () => {
  it('2026-03-29 (wiosna): ten sam czas scienny nastepnego dnia', () => {
    const start = new Date('2026-03-28T09:00:00Z'); // 10:00 CET
    expect(addCalendarDays(start, 1, 'Europe/Warsaw').toISOString()).toBe('2026-03-29T08:00:00.000Z'); // 10:00 CEST
  });
  it('2026-10-25 (jesien): ten sam czas scienny nastepnego dnia', () => {
    const start = new Date('2026-10-24T08:00:00Z'); // 10:00 CEST
    expect(addCalendarDays(start, 1, 'Europe/Warsaw').toISOString()).toBe('2026-10-25T09:00:00.000Z'); // 10:00 CET
  });
  it('termin kilkudniowy przez zmiane czasu', () => {
    const start = new Date('2026-03-27T14:00:00Z'); // 15:00 CET
    expect(addCalendarDays(start, 3, 'Europe/Warsaw').toISOString()).toBe('2026-03-30T13:00:00.000Z'); // 15:00 CEST
  });
});

describe('TimerEngine', () => {
  it('timer active jest wstrzymany w ciszy i wznowiony po niej (3 doby, FakeClock)', () => {
    const clock = new FakeClock(new Date('2026-06-01T08:00:00Z')); // 10:00
    const engine = new TimerEngine(clock, () => on);
    engine.scheduleActive('a', 20 * H);
    const fired: Date[] = [];
    const end = Date.parse('2026-06-04T08:00:00Z');
    while (clock.nowMs() < end) {
      for (const f of engine.poll()) {
        expect(f.id).toBe('a');
        fired.push(f.firedAt);
      }
      clock.advance(5 * M);
    }
    expect(fired.map((d) => d.toISOString())).toEqual(['2026-06-02T15:55:00.000Z']);
  });
  it('active nie odpala w ciszy nawet gdy zegarowy termin minal', () => {
    const clock = new FakeClock(new Date('2026-06-01T15:00:00Z')); // 17:00
    const engine = new TimerEngine(clock, () => on);
    engine.scheduleActive('a', 3 * H); // 17:00-19:00 = 2h, reszta 1h po 06:55
    clock.set(new Date('2026-06-02T01:00:00Z')); // 03:00
    expect(engine.poll()).toEqual([]);
    clock.set(new Date('2026-06-02T05:54:00Z')); // 07:54
    expect(engine.poll()).toEqual([]);
    clock.set(new Date('2026-06-02T05:55:00Z')); // 07:55
    expect(engine.poll().map((f) => f.id)).toEqual(['a']);
  });
  it('timer statutory odpala dokladnie w terminie takze w nocy', () => {
    const clock = new FakeClock(new Date('2026-06-01T08:00:00Z'));
    const engine = new TimerEngine(clock, () => on);
    const due = new Date('2026-06-02T01:00:00Z'); // 03:00 lokalnie, cisza
    engine.scheduleStatutory('s', due);
    clock.set(new Date(due.getTime() - 1));
    expect(engine.poll()).toEqual([]);
    clock.set(due);
    const f = engine.poll();
    expect(f.map((x) => x.id)).toEqual(['s']);
    expect(f[0]?.firedAt.getTime()).toBe(due.getTime());
    expect(engine.poll()).toEqual([]);
  });
  it('statutory w dniach kalendarzowych nie przesuwa sie przez DST', () => {
    const clock = new FakeClock(new Date('2026-03-28T09:00:00Z'));
    const engine = new TimerEngine(clock, () => on);
    const due = engine.scheduleStatutoryDays('s', 1, 'Europe/Warsaw');
    expect(due.toISOString()).toBe('2026-03-29T08:00:00.000Z');
  });
});
