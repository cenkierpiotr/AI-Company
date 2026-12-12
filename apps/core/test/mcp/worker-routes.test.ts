import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { AuditEntry } from '@acos/contracts';
import { FakeClock } from '@acos/testing';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import {
  EmptyVectorIndex,
  InMemoryTaskOwnership,
  TaskStepReporter,
  registerWorkerRoutes,
  withServicePoolCard,
} from '../../src/mcp/index.js';
import { AGENT, FULL_CARD, RecordingPublisher, TASK } from './helpers.js';

const OTHER_TASK = '44444444-4444-4444-8444-444444444444';
const OTHER_AGENT = '55555555-5555-4555-8555-555555555555';
const GOOD = 'service-token';

let app: ReturnType<typeof buildApp>;
let base: string;
let publisher: RecordingPublisher;
let audits: AuditEntry[];
let kpis: unknown[];
let n = 0;

beforeEach(async () => {
  publisher = new RecordingPublisher();
  audits = [];
  kpis = [];
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const newId = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const tasks = new InMemoryTaskOwnership({ [TASK]: AGENT, [OTHER_TASK]: OTHER_AGENT });
  app = buildApp({
    checks: { postgres: async () => undefined, nats: async () => undefined },
    register: (a) =>
      registerWorkerRoutes(a, {
        authenticate: async (req) => {
          const h = req.headers.authorization;
          if (h === `Bearer ${GOOD}`) return { kind: 'service', agentId: AGENT };
          if (h === 'Bearer human') return { kind: 'human' };
          return undefined;
        },
        tasks,
        audit: { append: async (e) => void audits.push(e) },
        tools: {
          clock, newId, instance: 'acme', namedQueries: {}, vectorIndex: new EmptyVectorIndex(), intents: publisher,
          approvals: { request: async () => ({ approvalId: newId() }) },
          kpi: { record: async (m) => void kpis.push(m) },
        },
        steps: new TaskStepReporter({ publisher, clock, newId, instance: 'acme', tasks }),
        access: { access: async () => FULL_CARD },
      }),
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await app.close();
});

const post = (path: string, body: unknown, token: string | null = GOOD) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
const step = (task_id: string) => ({ task_id, seq: 1, kind: 'tool_call', label: 'Krok', tool: 'record_kpi_metric' });
const connect = async (): Promise<Client> => {
  const c = new Client({ name: 't', version: '0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${GOOD}` } } }));
  return c;
};

describe('POST /internal/task-step (Fastify, JWT serwisowy)', () => {
  it('401 bez tokenu, ze złym tokenem i dla tokenu człowieka', async () => {
    expect((await post('/internal/task-step', step(TASK), null)).status).toBe(401);
    expect((await post('/internal/task-step', step(TASK), 'zly')).status).toBe(401);
    expect((await post('/internal/task-step', step(TASK), 'human')).status).toBe(401);
    expect(publisher.published).toHaveLength(0);
  });
  it('403 dla cudzego zadania + wpis audytu', async () => {
    const r = await post('/internal/task-step', step(OTHER_TASK));
    expect(r.status).toBe(403);
    expect(publisher.published).toHaveLength(0);
    expect(audits.some((a) => a.action === 'worker.task_access_denied')).toBe(true);
  });
  it('202 dla własnego zadania, aktor z tokenu', async () => {
    const r = await post('/internal/task-step', step(TASK));
    expect(r.status).toBe(202);
    expect(publisher.published[0]!.envelope.actor).toEqual({ kind: 'agent', id: AGENT });
  });
});

describe('POST /mcp (Fastify, JWT serwisowy)', () => {
  it('401 bez tokenu', async () => {
    expect((await post('/mcp', {}, null)).status).toBe(401);
  });
  it('200: lista narzędzi i wywołanie własnego zadania z audytem', async () => {
    const c = await connect();
    expect((await c.listTools()).tools).toHaveLength(5);
    const res = await c.callTool({ name: 'record_kpi_metric', arguments: { task_id: TASK, metric: 'tool_calls', value: 1, unit: 'szt' } });
    expect(res.isError).not.toBe(true);
    expect(kpis).toHaveLength(1);
    expect(audits.some((a) => a.action === 'worker.tool_call' && a.meta?.['kind'] === 'record_kpi_metric')).toBe(true);
    await c.close();
  });
  it('403 przy wywołaniu narzędzia na cudzym zadaniu (bez efektu)', async () => {
    const r = await post('/mcp', {
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'record_kpi_metric', arguments: { task_id: OTHER_TASK, metric: 'tool_calls', value: 1, unit: 'szt' } },
    });
    expect(r.status).toBe(403);
    expect(kpis).toHaveLength(0);
    expect(audits.some((a) => a.action === 'worker.task_access_denied')).toBe(true);
  });
  it('GET /mcp: 405 (serwer bezstanowy)', async () => {
    const r = await fetch(`${base}/mcp`, { headers: { authorization: `Bearer ${GOOD}` } });
    expect(r.status).toBe(405);
  });
});

describe('withServicePoolCard', () => {
  const empty = { access: async () => ({ tools: new Set<string>(), resources: new Set<string>(), prompts: new Set<string>() }) };
  it('pusta karta agenta serwisowego dostaje kartę puli; inni agenci zostają bez narzędzi', async () => {
    const src = withServicePoolCard(empty, async (id) => id === AGENT);
    expect((await src.access(AGENT)).tools.size).toBe(5);
    expect((await src.access(OTHER_AGENT)).tools.size).toBe(0);
  });
});
