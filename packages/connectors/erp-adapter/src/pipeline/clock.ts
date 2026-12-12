// Wstrzykiwany zegar i losowosc (eslint zabrania new Date(); testy musza byc deterministyczne).
export interface Clock {
  /** Biezacy czas w ms (epoch lub monotoniczny; liczy sie tylko roznica). */
  now(): number;
  sleep(ms: number): Promise<void>;
}
export type Random = () => number;

export const systemClock: Clock = {
  now: () => performance.timeOrigin + performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms))),
};

/** Zegar testowy: sleep przesuwa czas i zapisuje opoznienia, bez realnego czekania. */
export class ManualClock implements Clock {
  readonly sleeps: number[] = [];
  constructor(private t = 0) {}
  now(): number {
    return this.t;
  }
  sleep(ms: number): Promise<void> {
    const d = Math.max(0, ms);
    this.sleeps.push(d);
    this.t += d;
    return Promise.resolve();
  }
  advance(ms: number): void {
    this.t += ms;
  }
}

/** Deterministyczny PRNG (mulberry32) do testow. */
export function seededRandom(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
