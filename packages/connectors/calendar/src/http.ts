import {
  ConnectorApiError,
  mapHttpError,
  withRetry,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
} from '@acos/connector-sdk';

export interface TokenSource {
  getAccessToken(): Promise<string>;
}

export interface HttpDeps {
  transport: HttpTransport;
  tokens: TokenSource;
  correlationId?: () => string;
  sleep?: (ms: number) => Promise<void>;
}

let seq = 0;

/** Wywolanie z Bearer, mapowaniem bledow i retry (429/5xx/timeout) tylko gdy `idempotent`. */
export async function callJson(
  d: HttpDeps,
  service: string,
  what: string,
  req: HttpRequest,
  idempotent: boolean,
  okStatuses: readonly number[] = [],
): Promise<{ status: number; json: unknown }> {
  const cid = d.correlationId?.() ?? `${service}-${++seq}`;
  const token = await d.tokens.getAccessToken();
  const headers = { ...(req.headers ?? {}), authorization: `Bearer ${token}`, accept: 'application/json' };
  const res: HttpResponse = await withRetry(
    async () => {
      const r = await d.transport.request({ ...req, headers });
      if ((r.status < 200 || r.status >= 300) && !okStatuses.includes(r.status)) {
        throw new ConnectorApiError(mapHttpError(service, r.status, r.headers, cid, what));
      }
      return r;
    },
    { maxAttempts: 3, baseMs: 200, idempotent, ...(d.sleep ? { sleep: d.sleep } : {}) },
  );
  if (res.body.trim() === '') return { status: res.status, json: null };
  try {
    return { status: res.status, json: JSON.parse(res.body) };
  } catch {
    throw new ConnectorApiError(mapHttpError(service, 502, {}, cid, `${what}: odpowiedz nie jest JSON`));
  }
}

export function invalid(service: string, what: string): ConnectorApiError {
  return new ConnectorApiError(mapHttpError(service, 502, {}, `${service}-schema`, `${what}: odpowiedz niezgodna ze schematem`));
}
