import {
  context,
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
  type Attributes,
  type AttributeValue,
  type Context,
  type Span,
  type Tracer,
} from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BasicTracerProvider, BatchSpanProcessor, SimpleSpanProcessor, type SpanExporter } from '@opentelemetry/sdk-trace-base';

// W7: OpenTelemetry. Bez OTEL_EXPORTER_OTLP_ENDPOINT (i bez jawnego eksportera w testach) wszystko jest no-op:
// API OTel zwraca puste spany, wiec kod instrumentowany nie kosztuje nic i nie wymaga konfiguracji.
// Atrybuty przechodza przez `safeAttrs`: bez PII, tresci, sekretow.

const CORRELATION_KEY = Symbol.for('acos.correlation_id');
const SENSITIVE_KEY = /e-?mail|name|pesel|nip|phone|tel|address|adres|body|payload|prompt|content|token|secret|password|authorization|cookie|iban|query/i;
const PII_VALUE = /[^\s@]+@[^\s@]+\.[^\s@]+|\b\d{11}\b|\b\d{10}\b|\bPL\d{26}\b/;
const MAX_VALUE_LEN = 200;

let provider: BasicTracerProvider | undefined;
let contextManagerSet = false;

export interface TelemetryHandle {
  enabled: boolean;
  shutdown(): Promise<void>;
}

export interface TelemetryOptions {
  /** Domyslnie process.env.OTEL_EXPORTER_OTLP_ENDPOINT. Pusty = no-op. */
  endpoint?: string | undefined;
  serviceName?: string;
  /** Tylko testy: wlasny eksporter (np. InMemorySpanExporter), przetwarzany synchronicznie. */
  exporter?: SpanExporter;
}

function ensureContextManager(): void {
  if (contextManagerSet) return;
  const cm = new AsyncLocalStorageContextManager().enable();
  contextManagerSet = context.setGlobalContextManager(cm) || contextManagerSet;
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
}

export function initTelemetry(opts: TelemetryOptions = {}): TelemetryHandle {
  const endpoint = opts.endpoint ?? process.env['OTEL_EXPORTER_OTLP_ENDPOINT'];
  if (!opts.exporter && (!endpoint || endpoint.trim() === '')) return { enabled: false, shutdown: async () => undefined };
  ensureContextManager();
  const processor = opts.exporter
    ? new SimpleSpanProcessor(opts.exporter)
    : new BatchSpanProcessor(new OTLPTraceExporter({ url: `${(endpoint as string).replace(/\/+$/, '')}/v1/traces` }));
  const p = new BasicTracerProvider({
    resource: resourceFromAttributes({ 'service.name': opts.serviceName ?? process.env['OTEL_SERVICE_NAME'] ?? 'acos-core' }),
    spanProcessors: [processor],
  });
  provider = p;
  return {
    enabled: true,
    shutdown: async () => {
      if (provider === p) provider = undefined;
      await p.shutdown();
    },
  };
}

export function getTracer(): Tracer {
  return provider ? provider.getTracer('acos-core') : trace.getTracer('acos-core');
}

/** Usuwa atrybuty potencjalnie wrazliwe (po nazwie klucza lub wygladzie wartosci); dlugie stringi ucina. */
export function safeAttrs(attrs: Record<string, unknown> | undefined): Attributes {
  const out: Attributes = {};
  if (!attrs) return out;
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || SENSITIVE_KEY.test(k)) continue;
    if (typeof v === 'string') {
      if (PII_VALUE.test(v)) continue;
      out[k] = v.length > MAX_VALUE_LEN ? v.slice(0, MAX_VALUE_LEN) : v;
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      out[k] = v as AttributeValue;
    }
  }
  return out;
}

export function currentCorrelationId(ctx: Context = context.active()): string | undefined {
  const v = ctx.getValue(CORRELATION_KEY);
  return typeof v === 'string' ? v : undefined;
}

export function withCorrelation<T>(correlationId: string, fn: () => T): T {
  return context.with(context.active().setValue(CORRELATION_KEY, correlationId), fn);
}

export interface SpanOptions {
  kind?: SpanKind;
  attributes?: Record<string, unknown>;
  correlationId?: string | undefined;
  parent?: Context;
}

/** Uruchamia fn w nowym spanie (aktywnym w kontekscie); blad ustawia status ERROR (bez tresci wyjatku). */
export async function withSpan<T>(name: string, opts: SpanOptions, fn: (span: Span) => Promise<T>): Promise<T> {
  const base = opts.parent ?? context.active();
  const cid = opts.correlationId ?? currentCorrelationId(base);
  const baseWithCid = cid ? base.setValue(CORRELATION_KEY, cid) : base;
  const attrs = safeAttrs(opts.attributes);
  if (cid) attrs['acos.correlation_id'] = cid;
  const span = getTracer().startSpan(name, { kind: opts.kind ?? SpanKind.INTERNAL, attributes: attrs }, baseWithCid);
  const ctx = trace.setSpan(baseWithCid, span);
  try {
    return await context.with(ctx, () => fn(span));
  } catch (e) {
    span.setStatus({ code: SpanStatusCode.ERROR });
    span.setAttribute('error.type', e instanceof Error ? e.constructor.name : 'unknown');
    throw e;
  } finally {
    span.end();
  }
}

export const SPAN_KIND = SpanKind;
export { SpanStatusCode, context as otelContext, trace as otelTrace, propagation as otelPropagation };
