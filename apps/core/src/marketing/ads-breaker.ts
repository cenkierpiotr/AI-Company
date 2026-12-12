import type { CounterStore } from '../safety/counter-store.js';

/** Spec 6.2: odciecie API Ads przy wzroscie wydatkow o >20% w interwale godzinnym. */
export const DEFAULT_ADS_MAX_HOURLY_GROWTH_PCT = 20;
const HOUR_MS = 3_600_000;
const OPEN_KEY = 'breaker:ads-api:open';

export class AdsBreakerOpenError extends Error {
  constructor() {
    super('ads: circuit breaker otwarty (wzrost wydatkow ponad prog godzinowy), wywolania API Ads wstrzymane');
    this.name = 'AdsBreakerOpenError';
  }
}

export interface AdsBreakerConfig {
  maxGrowthPct: number;
  /** Czas wstrzymania po otwarciu; zamkniecie rowniez przez reset() (decyzja czlowieka). */
  cooldownMs: number;
  /** Minimalne wydatki (grosze) w poprzedniej godzinie, by liczyc wzrost procentowy (unika falszywych alarmow od zera). */
  minBaselineMinor: number;
}

export function adsBreakerConfigFromEnv(env: Record<string, string | undefined>): AdsBreakerConfig {
  const pct = Number(env['ACOS_ADS_MAX_HOURLY_GROWTH_PCT']);
  const cd = Number(env['ACOS_ADS_BREAKER_COOLDOWN_MS']);
  const base = Number(env['ACOS_ADS_MIN_BASELINE_MINOR']);
  return {
    maxGrowthPct: Number.isFinite(pct) && pct > 0 ? pct : DEFAULT_ADS_MAX_HOURLY_GROWTH_PCT,
    cooldownMs: Number.isInteger(cd) && cd > 0 ? cd : 6 * HOUR_MS,
    minBaselineMinor: Number.isInteger(base) && base >= 0 ? base : 1000,
  };
}

/**
 * Straznik wydatkow Ads. Wydatki per godzina zegarowa w CounterStore; gdy wydatki biezacej godziny przekrocza
 * wydatki poprzedniej o wiecej niz prog (a poprzednia >= minBaseline), breaker sie otwiera. Kazde wywolanie
 * API Ads musi przejsc przez assertAllowed() i recordSpend().
 */
export class AdsSpendGuard {
  constructor(
    private readonly store: CounterStore,
    private readonly nowMs: () => number,
    private readonly cfg: AdsBreakerConfig,
  ) {}

  private hourKey(offset: number): string {
    return `ads:spend:h${Math.floor(this.nowMs() / HOUR_MS) - offset}`;
  }

  async isOpen(): Promise<boolean> {
    return (await this.store.peek(OPEN_KEY, this.cfg.cooldownMs)) > 0;
  }

  async assertAllowed(): Promise<void> {
    if (await this.isOpen()) throw new AdsBreakerOpenError();
  }

  /** Rejestruje wydatek (grosze); zwraca true, gdy breaker wlasnie sie otworzyl. */
  async recordSpend(amountMinor: number): Promise<boolean> {
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw new Error('ads: kwota wydatku musi byc dodatnia liczba calkowita (grosze)');
    const cur = await this.store.add(this.hourKey(0), amountMinor, 2 * HOUR_MS);
    const prev = await this.store.peek(this.hourKey(1), 2 * HOUR_MS);
    if (prev >= this.cfg.minBaselineMinor && cur > prev * (1 + this.cfg.maxGrowthPct / 100)) {
      await this.store.reset(OPEN_KEY);
      await this.store.increment(OPEN_KEY, this.cfg.cooldownMs);
      return true;
    }
    return false;
  }

  async reset(): Promise<void> {
    await this.store.reset(OPEN_KEY);
  }
}
