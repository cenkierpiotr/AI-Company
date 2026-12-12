import { describe, expect, it } from 'vitest';
import { BreakerRegistry } from '../../src/safety/breaker-registry.js';
import { InMemoryCounterStore, type Clock } from '../../src/safety/counter-store.js';

class FakeClock implements Clock {
  t = Date.parse('2026-12-01T10:00:00Z');
  now(): Date {
    return new Date(this.t);
  }
}
const CFG = { threshold: 2, windowMs: 1000, cooldownMs: 5000 };

describe('BreakerRegistry', () => {
  it('register zwraca ten sam breaker dla tej samej nazwy', () => {
    const r = new BreakerRegistry(new InMemoryCounterStore(new FakeClock()));
    expect(r.register('llm.codix', CFG)).toBe(r.register('llm.codix', CFG));
  });
  it('odrzuca zla nazwe i inna konfiguracje pod ta sama nazwa', () => {
    const r = new BreakerRegistry(new InMemoryCounterStore(new FakeClock()));
    expect(() => r.register('Zla Nazwa', CFG)).toThrow();
    r.register('mail.smtp', CFG);
    expect(() => r.register('mail.smtp', { ...CFG, threshold: 9 })).toThrow();
  });
  it('snapshot: nazwy posortowane, open odzwierciedla stan', async () => {
    const clock = new FakeClock();
    const r = new BreakerRegistry(new InMemoryCounterStore(clock));
    const a = r.register('mail.smtp', CFG);
    r.register('llm.codix', CFG);
    expect(await r.snapshot()).toEqual([{ name: 'llm.codix', open: false }, { name: 'mail.smtp', open: false }]);
    await a.recordFailure();
    await a.recordFailure();
    expect(await r.snapshot()).toEqual([{ name: 'llm.codix', open: false }, { name: 'mail.smtp', open: true }]);
    clock.t += 5001;
    expect((await r.snapshot()).every((b) => !b.open)).toBe(true);
  });
  it('pusty rejestr = pusta lista', async () => {
    expect(await new BreakerRegistry(new InMemoryCounterStore(new FakeClock())).snapshot()).toEqual([]);
  });
});
