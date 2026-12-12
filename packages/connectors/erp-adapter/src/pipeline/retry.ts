import { ErpAdapterError } from '../http.js';
import type { Clock, Random } from './clock.js';

export interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}
export const DEFAULT_RETRY: RetryPolicy = { maxAttempts: 5, baseDelayMs: 500, maxDelayMs: 30000 };

/** Powtarzalne: blad sieci/timeout (status 0), 408, 425, 429 oraz 5xx. 4xx (auth, walidacja) i bledy parsowania nie. */
export function isRetryableError(e: unknown): boolean {
  if (!(e instanceof ErpAdapterError)) return false;
  const s = e.status;
  if (s === undefined) return false;
  return s === 0 || s === 408 || s === 425 || s === 429 || (s >= 500 && s <= 599);
}

/** Full jitter: losowo z [0, min(max, base * 2^(attempt-1))]. attempt liczone od 1. */
export function backoffDelayMs(attempt: number, policy: RetryPolicy, random: Random): number {
  const cap = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** (attempt - 1));
  return Math.floor(random() * cap);
}

export interface RetryDeps {
  clock: Clock;
  random: Random;
  policy?: RetryPolicy;
  isRetryable?: (e: unknown) => boolean;
  onRetry?: (info: { attempt: number; delayMs: number; error: unknown }) => void;
}

export async function withRetry<T>(fn: () => Promise<T>, deps: RetryDeps): Promise<{ value: T; attempts: number }> {
  const policy = deps.policy ?? DEFAULT_RETRY;
  const retryable = deps.isRetryable ?? isRetryableError;
  for (let attempt = 1; ; attempt++) {
    try {
      return { value: await fn(), attempts: attempt };
    } catch (error) {
      if (attempt >= policy.maxAttempts || !retryable(error)) {
        if (error instanceof ErpAdapterError) throw new RetryExhaustedError(error.message, attempt, error);
        throw error;
      }
      const delayMs = backoffDelayMs(attempt, policy, deps.random);
      deps.onRetry?.({ attempt, delayMs, error });
      await deps.clock.sleep(delayMs);
    }
  }
}

/** Blad po ostatniej probie (lub nie-powtarzalny); niesie liczbe prob i oryginal. */
export class RetryExhaustedError extends ErpAdapterError {
  constructor(message: string, readonly attempts: number, readonly cause: ErpAdapterError) {
    super(message, cause.status);
    this.name = 'RetryExhaustedError';
  }
}
