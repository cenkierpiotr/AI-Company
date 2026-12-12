import { InMemorySpanExporter } from '@opentelemetry/sdk-trace-base';
import { FakeClock } from '@acos/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { InMemoryWorkflowStore, WorkflowRuntime, deterministicInstanceId } from '../../src/process/workflow.js';
import { initTelemetry, safeAttrs, withSpan, type TelemetryHandle } from '../../src/telemetry/index.js';
import { traceConnectorTransport } from '../../src/telemetry/instrument.js';
import type { ProcessStep } from '@acos/contracts';

let exporter: InMemorySpanExporter;
let handle: TelemetryHandle;
beforeEach(() => {
  exporter = new InMemorySpanExporter();
  handle = initTelemetry({ exporter });
});
afterEach(async () => {
  await handle.shutdown();
});

const ok = async () => undefined;

describe('telemetria', () => {
  it('bez endpointu to no-op', async () => {
    const h = initTelemetry({ endpoint: '' });
    expect(h.enabled).toBe(false);
    await h.shutdown();
  });

  it('safeAttrs usuwa PII, tresci i sekrety', () => {
    const a = safeAttrs({ email: 'a@b.pl', 'x.note': 'jan@firma.pl', pesel: '12345678901', prompt: 'ala', ok: 'tak', n: 3, long: 'x'.repeat(500) });
    expect(Object.keys(a).sort()).toEqual(['long', 'n', 'ok']);
    expect((a['long'] as string).length).toBe(200);
  });

  it('span HTTP: trasa bez query, correlation id propagowany do odpowiedzi i spanow potomnych', async () => {
    const app = buildApp({
      checks: { postgres: ok, nats: ok },
      register: (a) => {
        a.get('/x/:id', async () => withSpan('inner', {}, async () => ({ ok: true })));
      },
    });
    const res = await app.inject({ method: 'GET', url: '/x/42?email=jan@firma.pl', headers: { 'x-correlation-id': 'corr-abcdef123' } });
    expect(res.headers['x-correlation-id']).toBe('corr-abcdef123');
    const spans = exporter.getFinishedSpans();
    const http = spans.find((s) => s.name.startsWith('HTTP GET'));
    const inner = spans.find((s) => s.name === 'inner');
    expect(http?.name).toBe('HTTP GET /x/:id');
    expect(JSON.stringify(http?.attributes)).not.toMatch(/jan@firma|42/);
    expect(inner?.attributes['acos.correlation_id']).toBe('corr-abcdef123');
    expect(inner?.spanContext().traceId).toBe(http?.spanContext().traceId);
    await app.close();
  });

  it('span konektora: nazwa, status, bez sciezki i naglowkow', async () => {
    const t = traceConnectorTransport('gus', { request: async () => ({ status: 503, headers: {}, body: 'sekret' }) });
    await withSpan('root', { correlationId: 'corr-xyz-123456' }, () => t.request({ method: 'GET', path: '/nip/1234567890?token=abc', headers: { authorization: 'x' } }));
    const s = exporter.getFinishedSpans().find((x) => x.name === 'connector.gus');
    expect(s?.attributes['acos.connector']).toBe('gus');
    expect(s?.attributes['http.response.status_code']).toBe(503);
    expect(s?.attributes['acos.correlation_id']).toBe('corr-xyz-123456');
    expect(s?.status.code).toBe(2);
    expect(JSON.stringify(s?.attributes)).not.toMatch(/1234567890|abc|sekret/);
  });

  it('spany krokow procesu z correlation id', async () => {
    const steps: ProcessStep[] = [{ kind: 'assign_task', id: 'a', agent: 'ag', task_type: 't.a' } as ProcessStep];
    const rt = new WorkflowRuntime({
      store: new InMemoryWorkflowStore(),
      clock: new FakeClock(new Date('2026-12-06T10:00:00Z')),
      executors: { assignTask: ok, requestApproval: ok, callDomain: async () => ({}), compensate: ok },
      steps: async () => steps,
    });
    await rt.start({ instanceId: deterministicInstanceId('e', 'd'), definitionId: 'd', correlationId: 'corr-proc-123456' }, steps);
    const step = exporter.getFinishedSpans().find((s) => s.name === 'process.step');
    expect(step?.attributes).toMatchObject({ 'acos.step.id': 'a', 'acos.step.kind': 'assign_task', 'acos.correlation_id': 'corr-proc-123456' });
    const adv = exporter.getFinishedSpans().find((s) => s.name === 'process.advance');
    expect(step?.parentSpanContext?.spanId).toBe(adv?.spanContext().spanId);
  });
});
