import { FakeAuditSink } from '@acos/core/safety/fake-audit-sink';
import { InMemoryCounterStore } from '@acos/core/safety/counter-store';
import {
  InMemoryMcpClientStore,
  McpGateway,
  McpToolRegistry,
  type McpCallAuditSink,
  type McpClient,
  type McpOutcome,
  type McpResultItem,
  type McpToolDefinition,
} from '../src/index.js';

export const FP_A = 'a'.repeat(64);
export const FP_B = 'b'.repeat(64);

export function client(over: Partial<McpClient> = {}): McpClient {
  return { id: 'c-a', name: 'klient-a', certFingerprint: FP_A, status: 'active', rateLimitPerMin: 3, allowedTools: new Set(['kb_search']), teamIds: ['t1'], orgUnitIds: [], ...over };
}

export function tool(items: McpResultItem[], over: Partial<McpToolDefinition> = {}): McpToolDefinition {
  return { name: 'kb_search', description: 'Szuka w bazie wiedzy.', inputSchema: { type: 'object' }, readOnly: true, handler: async () => items, ...over };
}

export function setup(items: McpResultItem[] = [{ text: 'Jawny fakt.', acl: [{ subjectType: 'team', subjectId: 't1', permission: 'read' }] }], clients: McpClient[] = [client()]) {
  const now = { t: new Date('2026-12-01T10:00:00Z') };
  const counters = new InMemoryCounterStore({ now: () => now.t });
  const audit = new FakeAuditSink();
  const calls: { clientId: string; toolName: string; outcome: McpOutcome }[] = [];
  const callAudit: McpCallAuditSink = { record: async (e) => void calls.push(e) };
  const registry = new McpToolRegistry();
  const t = tool(items);
  registry.publish(t);
  const gw = new McpGateway({ registry, clients: new InMemoryMcpClientStore(clients), counters, audit, callAudit });
  return { gw, registry, audit, calls, now, tool: t };
}
