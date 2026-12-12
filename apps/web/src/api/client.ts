import type { SessionInfo } from '@acos/contracts';

export interface ApiError {
  code: string;
  message: string;
  hint: string;
  status: number;
  retryAfterMs?: number;
}

const GENERIC_HINT = 'Spróbuj ponownie za chwilę. Jeśli problem się powtarza, skontaktuj się z administratorem.';

// Mapuje odpowiedź błędu core (Actionable Error) na błąd UI; nieznany kształt daje bezpieczny błąd ogólny.
export function parseApiError(body: unknown, status: number): ApiError {
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>;
    if (typeof b['code'] === 'string' && typeof b['message'] === 'string') {
      const e: ApiError = {
        code: b['code'],
        message: b['message'],
        hint: typeof b['fix_hint'] === 'string' && b['fix_hint'] ? b['fix_hint'] : GENERIC_HINT,
        status,
      };
      if (typeof b['retry_after_ms'] === 'number') e.retryAfterMs = b['retry_after_ms'];
      return e;
    }
  }
  return { code: 'INTERNAL', message: 'Wystąpił nieoczekiwany błąd.', hint: GENERIC_HINT, status };
}

export class ApiRequestError extends Error {
  constructor(
    readonly error: ApiError,
    readonly body?: unknown,
  ) {
    super(error.message);
  }
}

let csrf: string | undefined;

async function csrfToken(): Promise<string> {
  if (!csrf) {
    const res = await fetch('/api/v1/auth/me', { credentials: 'same-origin' });
    const body: unknown = await res.json().catch(() => undefined);
    if (!res.ok) throw new ApiRequestError(parseApiError(body, res.status));
    csrf = (body as SessionInfo).csrf_token;
  }
  return csrf;
}

// Wywołanie API core z przeglądarki: cookie sesji (same-origin) + X-CSRF-Token dla metod zmieniających stan.
export async function apiFetch<T>(path: string, init: { method?: string; body?: unknown; csrf?: boolean; headers?: Record<string, string> } = {}): Promise<T> {
  const method = init.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method !== 'GET' && init.csrf !== false) headers['X-CSRF-Token'] = await csrfToken();
  Object.assign(headers, init.headers);
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  if (res.status === 204) return undefined as T;
  const body: unknown = await res.json().catch(() => undefined);
  if (!res.ok) throw new ApiRequestError(parseApiError(body, res.status), body);
  return body as T;
}

export async function login(loginName: string, password: string): Promise<SessionInfo> {
  csrf = undefined;
  return apiFetch<SessionInfo>('/api/v1/auth/login', { method: 'POST', csrf: false, body: { login: loginName, password } });
}

export async function logout(): Promise<void> {
  await apiFetch<void>('/api/v1/auth/logout', { method: 'POST' });
  csrf = undefined;
}
