import { createError, type ActionableError, type ErrorCode } from '@acos/contracts';
import type { CryptoError, CryptoErrorCode } from '@acos/crypto';

const MAP: Record<CryptoErrorCode, ErrorCode> = {
  SUBJECT_SHREDDED: 'NOT_FOUND',
  KEY_NOT_FOUND: 'NOT_FOUND',
  INVALID_INPUT: 'VALIDATION_FAILED',
  DECRYPT_FAILED: 'INTERNAL',
  SECRET_NOT_FOUND: 'INTERNAL',
};

// Lokalny CryptoError (pakiet crypto bez zależności od contracts) na ActionableError dla warstw wyżej.
export function toActionableError(e: CryptoError, correlationId: string): ActionableError {
  const out = createError({ code: MAP[e.code], message: `${e.code}: ${e.message}`, correlation_id: correlationId });
  return { ...out, fix_hint: e.action };
}

export type Guarded<T> = { ok: true; value: T } | { ok: false; error: ActionableError };

// Granica warstwy API/repo: CryptoError na ActionableError, inne wyjątki na INTERNAL (bez treści, bez PII).
export async function guardCrypto<T>(correlationId: string, fn: () => Promise<T>): Promise<Guarded<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    if (isCryptoError(e)) return { ok: false, error: toActionableError(e, correlationId) };
    return {
      ok: false,
      error: createError({ code: 'INTERNAL', message: 'Nieoczekiwany błąd operacji na danych osobowych.', correlation_id: correlationId }),
    };
  }
}

const isCryptoError = (e: unknown): e is CryptoError =>
  e instanceof Error && e.name === 'CryptoError' && typeof (e as CryptoError).code === 'string';
