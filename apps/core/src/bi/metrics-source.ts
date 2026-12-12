// Port zrodla wartosci metryk. W tym module wylacznie implementacja syntetyczna (zero prawdziwych zrodel danych).
export interface MetricsSource {
  /** Wartosc metryki w okresie; undefined gdy zrodlo jej nie zna. */
  fetch(code: string, period: string): Promise<number | undefined>;
}

/** Syntetyczne wartosci dla firmy Lumera; deterministyczne, bez zegara i sieci. */
export class FakeMetricsSource implements MetricsSource {
  readonly calls: { code: string; period: string }[] = [];
  constructor(private readonly data: Record<string, Record<string, number>> = DEFAULT_LUMERA) {}
  async fetch(code: string, period: string): Promise<number | undefined> {
    this.calls.push({ code, period });
    return this.data[code]?.[period];
  }
}

export const DEFAULT_LUMERA: Record<string, Record<string, number>> = {
  revenue_total: { '2026-Q3': 1_250_000, '2026-Q4': 1_410_000 },
  active_customers: { '2026-Q3': 3_200, '2026-Q4': 3_540 },
  churn_rate_pct: { '2026-Q3': 2.4, '2026-Q4': 2.1 },
};
