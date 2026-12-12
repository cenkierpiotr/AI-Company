import { FakeClock } from '@acos/testing';
import { describe, expect, it } from 'vitest';
import { WhistleThrottle } from '../../src/whistle/routes.js';

describe('WhistleThrottle: eviction zamiast zerowania (R-21)', () => {
  it('przepelnienie mapy zrodel nie resetuje limitu zablokowanego zrodla', () => {
    const clock = new FakeClock(new Date('2026-12-02T10:00:00Z'));
    const t = new WhistleThrottle(clock, undefined, 3);
    for (let i = 0; i < 3; i++) t.hit('10.9.9.9');
    expect(t.check('10.9.9.9').allowed).toBe(false);
    // atakujacy zapelnia mape wieloma zrodlami; zablokowany wpis (najstarszy) moze zostac wypchniety,
    // ale pozostale wpisy nie sa zerowane
    for (let i = 0; i < 10_050; i++) t.hit(`ip-${i}`);
    for (let i = 0; i < 3; i++) t.hit('ip-10049');
    expect(t.check('ip-10049').allowed).toBe(false);
  });
});
