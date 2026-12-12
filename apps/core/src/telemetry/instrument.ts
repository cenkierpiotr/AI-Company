import { defaultTextMapGetter, type Span } from '@opentelemetry/api';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { currentCorrelationId, getTracer, otelContext, otelPropagation, otelTrace, safeAttrs, SPAN_KIND, SpanStatusCode, withSpan } from './tracing.js';

const CID_HEADER = 'x-correlation-id';
const CID_RE = /^[A-Za-z0-9:._-]{8,128}$/;
const SPAN = Symbol('acos.http.span');

/** Spany HTTP dla core: nazwa po szablonie trasy (bez query i bez parametrow), propagacja traceparent i x-correlation-id. */
export function registerHttpTracing(app: FastifyInstance): void {
  app.addHook('onRequest', (req, reply, done) => {
    const incoming = req.headers[CID_HEADER];
    const cid = typeof incoming === 'string' && CID_RE.test(incoming) ? incoming : randomUUID();
    reply.header(CID_HEADER, cid);
    const parent = otelPropagation.extract(otelContext.active(), req.headers, defaultTextMapGetter);
    const span = getTracer().startSpan(
      `HTTP ${req.method}`,
      { kind: SPAN_KIND.SERVER, attributes: { 'http.request.method': req.method, 'acos.correlation_id': cid } },
      parent,
    );
    (req as unknown as Record<symbol, Span>)[SPAN] = span;
    const ctx = otelTrace.setSpan(parent, span).setValue(Symbol.for('acos.correlation_id'), cid);
    otelContext.with(ctx, done);
  });
  app.addHook('onResponse', (req, reply, done) => {
    const span = (req as unknown as Record<symbol, Span | undefined>)[SPAN];
    if (span) {
      const route = req.routeOptions?.url ?? 'unmatched';
      span.updateName(`HTTP ${req.method} ${route}`);
      span.setAttributes(safeAttrs({ 'http.route': route, 'http.response.status_code': reply.statusCode }));
      if (reply.statusCode >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
      span.end();
    }
    done();
  });
}

interface TransportLike {
  request(req: { method: string; path: string; headers?: Record<string, string>; body?: string }): Promise<{ status: number; headers: Record<string, string>; body: string }>;
}

/** Owija transport konektora: span klienta z nazwa konektora, metoda i statusem; sciezka bez query (moze niesc identyfikatory). */
export function traceConnectorTransport(connector: string, inner: TransportLike): TransportLike {
  return {
    ...inner,
    request: (req) =>
      withSpan(`connector.${connector}`, { kind: SPAN_KIND.CLIENT, attributes: { 'acos.connector': connector, 'http.request.method': req.method } }, async (span) => {
        const cid = currentCorrelationId();
        const res = await inner.request(req);
        span.setAttributes(safeAttrs({ 'http.response.status_code': res.status, 'acos.correlation_id': cid }));
        if (res.status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
        return res;
      }),
  };
}
