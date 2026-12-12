import type { Clock } from './clock.js';
import type { FetchLike } from '../http.js';
import type { ErpProviderId } from '../registry.js';

export interface RateLimit {
  /** Maksymalna liczba zapytan w oknie. */
  requests: number;
  windowMs: number;
}

// Konserwatywne limity wlasne (ponizej limitow dostawcow; oficjalne wartosci NIEZWERYFIKOWANE bez kont testowych):
// Fakturownia ok. 1 zapytanie/s, wFirma 30/min, inFakt 1/s, iFirma 1/s. Nadpisywalne w konfiguracji.
export const DEFAULT_RATE_LIMITS: Record<ErpProviderId, RateLimit> = {
  fake: { requests: 1000, windowMs: 1000 },
  fakturownia: { requests: 60, windowMs: 60000 },
  wfirma: { requests: 30, windowMs: 60000 },
  infakt: { requests: 60, windowMs: 60000 },
  ifirma: { requests: 60, windowMs: 60000 },
};

/** Okno przesuwne: acquire() czeka (przez wstrzykniety zegar), az zwolni sie miejsce. */
export class RateLimiter {
  private readonly stamps: number[] = [];
  constructor(private readonly limit: RateLimit, private readonly clock: Clock) {
    if (limit.requests < 1 || limit.windowMs < 1) throw new Error('niepoprawny limit zapytan');
  }
  async acquire(): Promise<void> {
    for (;;) {
      const now = this.clock.now();
      while (this.stamps.length > 0 && (this.stamps[0] as number) <= now - this.limit.windowMs) this.stamps.shift();
      if (this.stamps.length < this.limit.requests) {
        this.stamps.push(now);
        return;
      }
      await this.clock.sleep((this.stamps[0] as number) + this.limit.windowMs - now);
    }
  }
}

/** Jeden limiter na dostawce (limit dotyczy konta u dostawcy, nie pojedynczego importu). */
export class RateLimiterRegistry {
  private readonly map = new Map<ErpProviderId, RateLimiter>();
  constructor(private readonly clock: Clock, private readonly limits: Partial<Record<ErpProviderId, RateLimit>> = {}) {}
  for(provider: ErpProviderId): RateLimiter {
    let l = this.map.get(provider);
    if (!l) {
      l = new RateLimiter(this.limits[provider] ?? DEFAULT_RATE_LIMITS[provider], this.clock);
      this.map.set(provider, l);
    }
    return l;
  }
}

/** Opakowuje fetch tak, ze kazde zapytanie HTTP (takze kolejne strony i ponowienia) zajmuje miejsce w limicie. */
export function rateLimitedFetch(inner: FetchLike, limiter: RateLimiter): FetchLike {
  return async (url, init) => {
    await limiter.acquire();
    return inner(url, init);
  };
}
