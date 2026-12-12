import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Envelope } from '@acos/contracts';
import { FakeClock } from '@acos/testing';
import { z } from 'zod';
import {
  EmptyVectorIndex,
  createMcpServer,
  type ApprovalPort,
  type EnvelopePublisher,
  type KpiSink,
  type McpToolDeps,
  type ToolAccess,
} from '../../src/mcp/index.js';

export const AGENT = '11111111-1111-4111-8111-111111111111';
/** Karta ze wszystkimi narzedziami MCP (dla testow transportu, ktore nie dotycza prunowania). */
export const FULL_CARD: ToolAccess = {
  tools: new Set(['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric']),
  resources: new Set(),
  prompts: new Set(),
};
export const TASK = '22222222-2222-4222-8222-222222222222';

export class RecordingPublisher implements EnvelopePublisher {
  readonly published: { subject: string; envelope: Envelope }[] = [];
  failWith: string | null = null;
  async publish(subject: string, envelope: Envelope) {
    if (this.failWith) return { ok: false as const, reason: this.failWith };
    this.published.push({ subject, envelope });
    return { ok: true as const };
  }
}

export interface Harness {
  deps: McpToolDeps;
  publisher: RecordingPublisher;
  approvals: { requested: Parameters<ApprovalPort['request']>[0][] };
  kpis: Parameters<KpiSink['record']>[0][];
  client: Client;
  call(name: string, args: Record<string, unknown>): Promise<{ isError: boolean; body: Record<string, unknown> }>;
  close(): Promise<void>;
}

let counter = 0;
export async function makeHarness(extra: Partial<McpToolDeps> = {}): Promise<Harness> {
  const publisher = new RecordingPublisher();
  const approvals = { requested: [] as Parameters<ApprovalPort['request']>[0][] };
  const kpis: Parameters<KpiSink['record']>[0][] = [];
  const deps: McpToolDeps = {
    clock: new FakeClock(new Date('2026-12-01T10:00:00Z')),
    newId: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`,
    instance: 'acme',
    namedQueries: {
      task_status: {
        description: 'Status zadania agenta',
        params: z.strictObject({ task_id: z.uuid() }),
        taintSource: 'system:db.tasks',
        run: async (p) => [{ task_id: (p as { task_id: string }).task_id, state: 'running' }],
      },
      inbox_message: {
        description: 'Treść wiadomości (zewnętrzna)',
        params: z.strictObject({ id: z.string() }),
        taintSource: 'external:inbox',
        run: async () => [{ text: 'Treść od klienta' }],
      },
    },
    vectorIndex: new EmptyVectorIndex(),
    intents: publisher,
    approvals: {
      async request(r) {
        approvals.requested.push(r);
        return { approvalId: '33333333-3333-4333-8333-333333333333' };
      },
    },
    kpi: {
      async record(m) {
        kpis.push(m);
      },
    },
    ...extra,
  };
  const server = createMcpServer(deps, { agentId: AGENT });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(b);
  return {
    deps,
    publisher,
    approvals,
    kpis,
    client,
    async call(name, args) {
      const r = (await client.callTool({ name, arguments: args })) as {
        isError?: boolean;
        content: { type: string; text: string }[];
      };
      return { isError: r.isError === true, body: JSON.parse(r.content[0]!.text) as Record<string, unknown> };
    },
    async close() {
      await client.close();
      await server.close();
    },
  };
}
