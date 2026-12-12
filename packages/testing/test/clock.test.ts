import { describe, expect, it } from 'vitest';
import { FakeClock } from '../src/clock.js';

describe('FakeClock', () => {
  it('startuje z podanej daty i przesuwa sie recznie', () => {
    const c = new FakeClock(new Date('2026-01-01T00:00:00Z'));
    expect(c.nowMs()).toBe(Date.parse('2026-01-01T00:00:00Z'));
    c.advance(1500);
    expect(c.now().toISOString()).toBe('2026-01-01T00:00:01.500Z');
    c.set(new Date('2027-01-01T00:00:00Z'));
    expect(c.nowMs()).toBe(Date.parse('2027-01-01T00:00:00Z'));
  });
  it('now() zwraca kopie (mutacja nie psuje zegara)', () => {
    const c = new FakeClock(new Date('2026-01-01T00:00:00Z'));
    c.now().setFullYear(1999);
    expect(c.now().getUTCFullYear()).toBe(2026);
  });
});
