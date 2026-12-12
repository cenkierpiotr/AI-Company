/** Limity KSeF 2.0 (srodowisko produkcyjne i test, GET/POST per kontekst+IP): req/s, req/min, req/h. */
export interface RateLimit {
  perSecond: number;
  perMinute: number;
  perHour: number;
}

export type RateGroup = 'invoiceExport' | 'invoiceMetadata' | 'invoiceExportStatus' | 'invoiceDownload';

/** Wartosci z OpenAPI/ksef-docs (limity-api.md): eksport i metadane 8/16/20, status eksportu 10/60/600, faktura 8/16/64. */
export const KSEF_RATE_LIMITS: Record<RateGroup, RateLimit> = {
  invoiceExport: { perSecond: 8, perMinute: 16, perHour: 20 },
  invoiceMetadata: { perSecond: 8, perMinute: 16, perHour: 20 },
  invoiceExportStatus: { perSecond: 10, perMinute: 60, perHour: 600 },
  invoiceDownload: { perSecond: 8, perMinute: 16, perHour: 64 },
};

const WINDOWS: readonly { key: keyof RateLimit; ms: number }[] = [
  { key: 'perSecond', ms: 1000 },
  { key: 'perMinute', ms: 60_000 },
  { key: 'perHour', ms: 3_600_000 },
];

export interface RateLimiterOptions {
  nowMs: () => number;
  sleep: (ms: number) => Promise<void>;
  limits?: Record<RateGroup, RateLimit>;
  /** Zapas bezpieczenstwa: ulamek limitu, ktory wolno zuzyc (domyslnie 1 = pelny limit). */
  headroom?: number;
}

/**
 * Limiter z przesuwajacym sie oknem (KSeF liczy tak samo, bez wyrownania do :00).
 * Wszystkie progi dzialaja rownolegle; `acquire` czeka do pierwszej chwili, w ktorej mozna wyslac zadanie.
 */
export class SlidingWindowLimiter {
  private readonly hits = new Map<RateGroup, number[]>();
  private readonly blockedUntil = new Map<RateGroup, number>();
  private readonly limits: Record<RateGroup, RateLimit>;

  constructor(private readonly o: RateLimiterOptions) {
    this.limits = o.limits ?? KSEF_RATE_LIMITS;
  }

  private cap(limit: number): number {
    return Math.max(1, Math.floor(limit * (this.o.headroom ?? 1)));
  }

  /** Ile ms trzeba poczekac, zeby wyslac kolejne zadanie z grupy (0 = mozna teraz). */
  waitMs(group: RateGroup): number {
    const now = this.o.nowMs();
    const hits = (this.hits.get(group) ?? []).filter((t) => t > now - 3_600_000);
    this.hits.set(group, hits);
    let wait = Math.max(0, (this.blockedUntil.get(group) ?? 0) - now);
    for (const w of WINDOWS) {
      const cap = this.cap(this.limits[group][w.key]);
      const inWindow = hits.filter((t) => t > now - w.ms);
      if (inWindow.length >= cap) {
        // najstarsze trafienie, ktore musi wypasc z okna
        const oldest = inWindow[inWindow.length - cap] as number;
        wait = Math.max(wait, oldest + w.ms - now);
      }
    }
    return wait;
  }

  async acquire(group: RateGroup): Promise<number> {
    let waited = 0;
    for (;;) {
      const w = this.waitMs(group);
      if (w <= 0) break;
      await this.o.sleep(w);
      waited += w;
    }
    const hits = this.hits.get(group) ?? [];
    hits.push(this.o.nowMs());
    this.hits.set(group, hits);
    return waited;
  }

  /** Reakcja na HTTP 429: blokada grupy na Retry-After sekund. */
  block(group: RateGroup, retryAfterSeconds: number): void {
    const until = this.o.nowMs() + Math.max(1, retryAfterSeconds) * 1000;
    this.blockedUntil.set(group, Math.max(this.blockedUntil.get(group) ?? 0, until));
  }
}
