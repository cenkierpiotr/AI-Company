import { FakeClock } from '@acos/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  EmptyVectorIndex,
  ServiceTokenRegistry,
  TaskStepReporter,
  startMcpHttpServer,
  type McpCatalog,
  type McpHttpServer,
  type ToolAccess,
  InMemoryTaskOwnership,
} from '../../src/mcp/index.js';
import { AGENT, RecordingPublisher, TASK } from './helpers.js';

// M2-G1: filtr T10 podpięty w transporcie HTTP (tools/list, resources/list, prompts/list, tools/call).

const TOKEN = 'p'.repeat(40);
const CATALOG: McpCatalog = {
  resources: [
    { uri: 'acos://policy/faktury', name: 'Faktury', version: '1.0.0', text: 'a' },
    { uri: 'acos://policy/hr', name: 'HR', version: '1.0.0', text: 'b' },
  ],
  prompts: [
    { name: 'ocena-cv', version: '1.0.0', description: 'CV', text: 'x' },
    { name: 'klasyfikacja', version: '1.0.0', description: 'K', text: 'y' },
  ],
};
let srv: McpHttpServer;
let card: ToolAccess;
let n = 0;

beforeEach(async () => {
  card = { tools: new Set(['query_domain']), resources: new Set(['acos://policy/faktury']), prompts: new Set(['ocena-cv']) };
  const publisher = new RecordingPublisher();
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
    access: { access: async () => card },
    catalog: CATALOG,
  });
});
afterEach(async () => {
  await srv.close();
});

interface Rpc {
  result: { tools: { name: string }[]; resources: { uri: string }[]; prompts: { name: string }[]; isError?: boolean; content?: unknown };
}

async function rpc(method: string, params: Record<string, unknown> = {}): Promise<Rpc> {
  const r = await fetch(`http://127.0.0.1:${srv.port}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return (await r.json()) as Rpc;
}

describe('prunowanie przez HTTP', () => {
  it('tools/list zwraca tylko narzędzia z karty', async () => {
    const r = await rpc('tools/list');
    expect(r.result.tools.map((t) => t.name)).toEqual(['query_domain']);
  });

  it('resources/list i prompts/list zwracają tylko pozycje z karty', async () => {
    expect((await rpc('resources/list')).result.resources.map((x) => x.uri)).toEqual(['acos://policy/faktury']);
    expect((await rpc('prompts/list')).result.prompts.map((x) => x.name)).toEqual(['ocena-cv']);
  });

  it('tools/call spoza karty zwraca FORBIDDEN', async () => {
    const r = await rpc('tools/call', { name: 'record_kpi_metric', arguments: {} });
    expect(r.result.isError).toBe(true);
    expect(JSON.stringify(r.result.content)).toContain('FORBIDDEN');
  });

  it('zmiana karty działa bez restartu serwera', async () => {
    card = { tools: new Set(), resources: new Set(), prompts: new Set() };
    expect((await rpc('tools/list')).result.tools).toEqual([]);
  });
});
