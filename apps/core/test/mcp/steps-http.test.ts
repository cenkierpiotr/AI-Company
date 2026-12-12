import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { FakeClock } from '@acos/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  EmptyVectorIndex,
  ServiceTokenRegistry,
  TaskStepReporter,
  startMcpHttpServer,
  type McpHttpServer,
  InMemoryTaskOwnership,
} from '../../src/mcp/index.js';
import { FULL_CARD, AGENT, RecordingPublisher, TASK } from './helpers.js';

const TOKEN = 'k'.repeat(40);
let srv: McpHttpServer;
let publisher: RecordingPublisher;
let n = 0;

beforeEach(async () => {
  publisher = new RecordingPublisher();
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const newId = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  srv = await startMcpHttpServer({
    host: '127.0.0.1',
    port: 0,
    tokens: new ServiceTokenRegistry({ [AGENT]: TOKEN }),
    tools: {
      clock, newId, instance: 'acme', namedQueries: {}, vectorIndex: new EmptyVectorIndex(),
      intents: publisher,
      approvals: { request: async () => ({ approvalId: newId() }) },
      kpi: { record: async () => undefined },
    },
    steps: new TaskStepReporter({ publisher, clock, newId, instance: 'acme', tasks: new InMemoryTaskOwnership({ [TASK]: AGENT }) }),
    // Pelna karta (wszystkie 5 narzedzi): testy nie dotycza prunowania, ale access jest wymagane (fail closed).
    access: { access: async () => FULL_CARD },
  });
});
afterEach(async () => {
  await srv.close();
});

const step = { task_id: TASK, seq: 1, kind: 'tool_call', label: 'Odczyt statusu', tool: 'query_domain' };
const post = (path: string, body: unknown, token: string | null = TOKEN) =>
  fetch(`http://127.0.0.1:${srv.port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });

describe('MCP Streamable HTTP z tokenem serwisowym', () => {
  it('odrzuca brak i zły token kodem 401', async () => {
    expect((await post('/mcp', {}, null)).status).toBe(401);
    expect((await post('/mcp', {}, 'z'.repeat(40))).status).toBe(401);
    expect((await post('/internal/task-step', step, null)).status).toBe(401);
  });

  it('z poprawnym tokenem wystawia listę narzędzi przez HTTP', async () => {
    const client = new Client({ name: 't', version: '0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${srv.port}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${TOKEN}` } },
      }),
    );
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(5);
    await client.close();
  });
});

describe('POST /internal/task-step (evt.task.step)', () => {
  it('emituje evt.task.step z aktorem z tokenu, nie z treści żądania', async () => {
    const res = await post('/internal/task-step', { ...step });
    expect(res.status).toBe(202);
    expect(publisher.published).toHaveLength(1);
    const { subject, envelope } = publisher.published[0]!;
    expect(subject).toBe('evt.task.step');
    expect(envelope.actor).toEqual({ kind: 'agent', id: AGENT });
    expect(envelope.payload).toMatchObject(step);
    expect(envelope.idempotency_key).toBe(`task-step:${AGENT}:${TASK}:1`);
  });

  it('odrzuca niepoprawny krok jako Actionable Error 400 i nic nie publikuje', async () => {
    const res = await post('/internal/task-step', { ...step, kind: 'wymyslony' });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('VALIDATION_FAILED');
    expect(publisher.published).toHaveLength(0);
  });

  it('F-08: odrzuca krok dla zadania cudzego lub nieistniejącego kodem 403 i nic nie publikuje', async () => {
    const obce = '99999999-9999-4999-8999-999999999999';
    expect((await post('/internal/task-step', { ...step, task_id: obce })).status).toBe(403);
    expect(publisher.published).toHaveLength(0);
  });

  it('F-08: klucz idempotencji zawiera agent_id (brak kolizji między agentami)', async () => {
    await post('/internal/task-step', step);
    const key = publisher.published[0]!.envelope.idempotency_key;
    expect(key).toContain(AGENT);
  });

  it('awaria magistrali daje 503', async () => {
    publisher.failWith = 'NATS niedostępny';
    expect((await post('/internal/task-step', step)).status).toBe(503);
  });
});
