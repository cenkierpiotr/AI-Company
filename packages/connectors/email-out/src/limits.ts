// M4-T03: limity wysylki e-mail (dzienny, na domene, na kontakt) i rozgrzewanie skrzynki.
// Wartosci z instance_settings.email_limits; parser jest fail closed: zle dane nie daja sie uzyc.

export interface WarmupLimits {
  /** Limit pierwszego dnia rozgrzewania. */
  start: number;
  /** Wzrost limitu na kazdy kolejny dzien. */
  step: number;
  /** Sufit rozgrzewania (limit dzienny i tak obowiazuje). */
  max: number;
}

export interface EmailLimits {
  daily: number;
  perDomain: number;
  perContact: number;
  warmup: WarmupLimits;
}

export const DEFAULT_EMAIL_LIMITS: EmailLimits = {
  daily: 200,
  perDomain: 40,
  perContact: 2,
  warmup: { start: 20, step: 10, max: 200 },
};

const DAY_MS = 86_400_000;

function num(v: unknown, field: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw new Error(`email_limits.${field}: oczekiwano liczby calkowitej ${min}-${max}`);
  }
  return v;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Parsuje wartosc instance_settings.email_limits; brak klucza to blad (domyslne wartosci ustawia migracja). */
export function parseEmailLimits(value: unknown): EmailLimits {
  if (!isRecord(value)) throw new Error('email_limits: oczekiwano obiektu');
  const warmup = value['warmup'];
  if (!isRecord(warmup)) throw new Error('email_limits.warmup: oczekiwano obiektu');
  return {
    daily: num(value['daily'], 'daily', 1, 5000),
    perDomain: num(value['per_domain'], 'per_domain', 1, 5000),
    perContact: num(value['per_contact'], 'per_contact', 1, 100),
    warmup: {
      start: num(warmup['start'], 'warmup.start', 0, 5000),
      step: num(warmup['step'], 'warmup.step', 0, 5000),
      max: num(warmup['max'], 'warmup.max', 1, 5000),
    },
  };
}

/**
 * Limit dnia z rozgrzewania: start + dni * step, nie wiecej niz max i nie wiecej niz limit dzienny.
 * Brak daty rozpoczecia rozgrzewania to najostrzejszy wariant (start), nigdy pelny limit.
 */
export function warmupDailyLimit(limits: EmailLimits, warmupStartedAt: Date | null, now: Date): number {
  if (warmupStartedAt === null) return Math.min(limits.daily, limits.warmup.start);
  const days = Math.max(0, Math.floor((now.getTime() - warmupStartedAt.getTime()) / DAY_MS));
  const grown = limits.warmup.start + days * limits.warmup.step;
  return Math.min(limits.daily, limits.warmup.max, grown);
}
