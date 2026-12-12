import type { CounterStore } from '../safety/counter-store.js';
import type { MailTransport, OutboundMailParts } from './mail-content.js';

/** Spec 6.2: twardy limit 50 maili/minute na instancje (circuit breaker poczty wychodzacej). */
export const DEFAULT_MAIL_MAX_PER_MIN = 50;
export const MAIL_RATE_KEY = 'mail:out:instance';

export class MailRateLimitError extends Error {
  constructor(readonly limit: number) {
    super(`mail: przekroczono limit ${limit} wiadomosci na minute (circuit breaker poczty wychodzacej)`);
    this.name = 'MailRateLimitError';
  }
}

/** ACOS_MAIL_MAX_PER_MIN: calkowita liczba > 0, inaczej domyslne 50. Nie da sie wylaczyc limitu przez env. */
export function mailMaxPerMinFromEnv(env: Record<string, string | undefined>): number {
  const n = Number(env['ACOS_MAIL_MAX_PER_MIN']);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_MAIL_MAX_PER_MIN;
}

/** Dekorator transportu: licznik w oknie 60 s (CounterStore, w produkcji Postgres); ponad limit wiadomosc nie opuszcza systemu. */
export class RateLimitedMailTransport implements MailTransport {
  constructor(
    private readonly inner: MailTransport,
    private readonly store: CounterStore,
    private readonly maxPerMin: number = DEFAULT_MAIL_MAX_PER_MIN,
  ) {}
  async send(m: OutboundMailParts): Promise<void> {
    const n = await this.store.increment(MAIL_RATE_KEY, 60_000);
    if (n > this.maxPerMin) throw new MailRateLimitError(this.maxPerMin);
    await this.inner.send(m);
  }
}
