import { ConnectorApiError } from './errors.js';
import { TransportError } from './fetch-transport.js';

export interface RetryOptions {
  maxAttempts: number;
  baseMs: number;
  /** Wstrzykiwane w testach. */
  sleep?: (ms: number) => Promise<void>;
  /**
   * Retry tylko gdy operacja jest bezpieczna do powtorzenia (GET/PUT/DELETE lub zapis z kluczem
   * idempotencji). Domyslnie false: brak powtorzen (fail closed).
   */
  idempotent?: boolean;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function retryDelay(e: unknown, attempt: number, baseMs: number): number | null {
  if (e instanceof ConnectorApiError) {
    const code = e.actionable.code;
    if (code === 'RATE_LIMITED' || code === 'UNAVAILABLE') {
      const ra = (e.actionable as { retry_after_ms?: number }).retry_after_ms;
      return ra ?? baseMs * 2 ** attempt;
    }
    return null;
  }
  if (e instanceof TransportError && (e.kind === 'timeout' || e.kind === 'network')) return baseMs * 2 ** attempt;
  return null;
}

/** Powtarza funkcje przy 429/5xx/timeout; szanuje Retry-After (retry_after_ms z mapHttpError). */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: RetryOptions = { maxAttempts: 3, baseMs: 200 },
): Promise<T> {
  const sleep = opts.sleep ?? defaultSleep;
  const max = Math.max(1, opts.maxAttempts);
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (opts.idempotent !== true || attempt + 1 >= max) throw e;
      const delay = retryDelay(e, attempt, opts.baseMs);
      if (delay === null) throw e;
      await sleep(delay);
    }
  }
}
