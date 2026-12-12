import { createError, type ActionableError, type ErrorCode } from '@acos/contracts';

/** Blad uslugi zewnetrznej z juz zmapowanym Actionable Error (bez danych z odpowiedzi w message). */
export class ConnectorApiError extends Error {
  constructor(public readonly actionable: ActionableError) {
    super(actionable.message);
    this.name = 'ConnectorApiError';
  }
}

/** Wspolne mapowanie statusow HTTP na katalog Actionable Error (jak w ksef-read). */
export function mapHttpError(
  service: string,
  status: number,
  headers: Record<string, string>,
  correlationId: string,
  what: string,
): ActionableError {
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
    message: `${service} ${what}: HTTP ${status}`,
    correlation_id: correlationId,
    ...(code === 'RATE_LIMITED' || code === 'UNAVAILABLE'
      ? { retry_after_ms: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 30_000 }
      : {}),
  });
}
