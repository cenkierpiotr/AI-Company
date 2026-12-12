import { describe, expect, it } from 'vitest';
import { CircuitBreaker, InMemoryCounterStore, type Clock } from '../../src/safety/counter-store.js';

class FakeClock implements Clock {
  constructor(private t = Date.parse('2026-11-30T10:00:00Z')) {}
  now(): Date {
    return new Date(this.t);
  }
  advance(ms: number): void {
    this.t += ms;
  }
}

describe('InMemoryCounterStore', () => {
  it('liczy w oknie i zeruje po jego upływie', async () => {
    const clock = new FakeClock();
    const s = new InMemoryCounterStore(clock);
    expect(await s.increment('k', 1000)).toBe(1);
    expect(await s.increment('k', 1000)).toBe(2);
    expect(await s.peek('k', 1000)).toBe(2);
    clock.advance(1001);
    expect(await s.peek('k', 1000)).toBe(0);
    expect(await s.increment('k', 1000)).toBe(1);
  });

  it('klucze są niezależne, reset zeruje', async () => {
    const s = new InMemoryCounterStore(new FakeClock());
    await s.increment('a', 1000);
    await s.increment('b', 1000);
    await s.reset('a');
    expect(await s.peek('a', 1000)).toBe(0);
    expect(await s.peek('b', 1000)).toBe(1);
  });
});

describe('CircuitBreaker', () => {
  const cfg = { threshold: 3, windowMs: 60_000, cooldownMs: 30_000 };

  it('otwiera się po N błędach w oknie i zamyka po czasie', async () => {
    const clock = new FakeClock();
    const b = new CircuitBreaker('connector:mail', cfg, new InMemoryCounterStore(clock));
    expect(await b.isOpen()).toBe(false);
    await b.recordFailure();
    await b.recordFailure();
    expect(await b.isOpen()).toBe(false);
    await b.recordFailure();
    expect(await b.isOpen()).toBe(true);
    clock.advance(29_999);
    expect(await b.isOpen()).toBe(true);
    clock.advance(2);
    expect(await b.isOpen()).toBe(false);
  });

  it('błędy rozłożone poza oknem nie otwierają breakera', async () => {
    const clock = new FakeClock();
    const b = new CircuitBreaker('x', cfg, new InMemoryCounterStore(clock));
    await b.recordFailure();
    await b.recordFailure();
    clock.advance(60_001);
    await b.recordFailure();
    expect(await b.isOpen()).toBe(false);
  });

  it('sukces zeruje licznik błędów', async () => {
    const b = new CircuitBreaker('x', cfg, new InMemoryCounterStore(new FakeClock()));
    await b.recordFailure();
    await b.recordFailure();
    await b.recordSuccess();
    await b.recordFailure();
    expect(await b.isOpen()).toBe(false);
  });
});

describe('InMemoryCounterStore.add', () => {
  it('dodaje wartość w oknie i zeruje po wygaśnięciu', async () => {
    let t = 0;
    const store = new InMemoryCounterStore({ now: () => new Date(t) });
    expect(await store.add('k', 5, 1000)).toBe(5);
    expect(await store.add('k', 7, 1000)).toBe(12);
    t = 2000;
    expect(await store.add('k', 3, 1000)).toBe(3);
  });
});
