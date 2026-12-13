import { ConnectorApiError, mapHttpError, withRetry, type HttpRequest, type HttpResponse, type HttpTransport } from '@acos/connector-sdk';

export interface HttpDeps {
  transport: HttpTransport;
  correlationId: () => string;
  retry?: { maxAttempts: number; baseMs: number; sleep?: (ms: number) => Promise<void> };
}

/** Zadanie z mapowaniem bledow; retry (429/5xx/timeout) tylko dla GET/PUT/DELETE (idempotentne). */
export async function call(deps: HttpDeps, service: string, what: string, req: HttpRequest): Promise<HttpResponse> {
  const idempotent = req.method === 'GET' || req.method === 'PUT' || req.method === 'DELETE';
  return withRetry(
    async () => {
      const res = await deps.transport.request(req);
      if (res.status < 200 || res.status >= 300) {
        throw new ConnectorApiError(mapHttpError(service, res.status, lower(res.headers), deps.correlationId(), what));
      }
      return res;
    },
    { ...(deps.retry ?? { maxAttempts: 3, baseMs: 200 }), idempotent },
  );
}

export function lower(h: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
}

export function parseJson<T>(body: string): T {
  return JSON.parse(body) as T;
}
