import { createError, type ActionableError, type ErrorCode } from '@acos/contracts';

/** Blad API KSeF z juz zmapowanym Actionable Error (bez danych z odpowiedzi w message). */
export class KsefApiError extends Error {
  constructor(public readonly actionable: ActionableError) {
    super(actionable.message);
    this.name = 'KsefApiError';
  }
}

/** Mapowanie statusow HTTP KSeF na katalog Actionable Error (spike: docs/spikes/ksef-2.md, sekcja 5). */
export function mapKsefError(status: number, headers: Record<string, string>, correlationId: string, what: string): ActionableError {
  let code: ErrorCode;
  switch (status) {
    case 400:
    case 422:
      code = 'VALIDATION_FAILED';
      break;
    case 401:
      code = 'UNAUTHENTICATED';
      break;
    case 403:
      code = 'FORBIDDEN';
      break;
    case 404:
      code = 'NOT_FOUND';
      break;
    case 429:
      code = 'RATE_LIMITED';
      break;
    default:
      code = status >= 500 ? 'UNAVAILABLE' : 'INTERNAL';
  }
  const retryAfter = Number(headers['retry-after']);
  return createError({
    code,
    message: `KSeF ${what}: HTTP ${status}`,
    correlation_id: correlationId,
    ...(code === 'RATE_LIMITED' || code === 'UNAVAILABLE'
      ? { retry_after_ms: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 30_000 }
      : {}),
  });
}
