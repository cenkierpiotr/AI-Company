import { describe, expect, it } from 'vitest';
import { FakeAuditSink } from '@acos/core/safety/fake-audit-sink';
import { InMemoryCounterStore } from '@acos/core/safety/counter-store';
import { InMemoryProcessStore } from '@acos/core/process/engine';
import { ControlPlaneService, InMemoryControlPlaneState, InMemoryManifestStore, InMemoryTaskReader, ProcessCatalog } from '@acos/core/control-plane/index';
import { InMemoryMcpClientStore, McpGateway, McpPublishError, McpToolRegistry, createControlTools, publishControlTools, registerControlToolsIfEnabled } from '../src/index.js';
import { FP_A, client } from './helpers.js';

const YAML = `id: 00000000-0000-4000-8000-0000000000d4
name: collections
trigger:
  event_type: evt.receivable.overdue
steps:
  - id: a
    kind: assign_task
    agent: dunning-agent
    task_type: collections.match_payments
`;
const ALL = ['agents_register_manifest', 'agents_create', 'processes_start', 'tasks_list', 'knowledge_query'];

function setup() {
  const processes = new InMemoryProcessStore();
  const tasks = new InMemoryTaskReader();
  const state = new InMemoryControlPlaneState();
  const manifests = new InMemoryManifestStore();
  const service = new ControlPlaneService({
    manifests,
    state,
    processes,
    catalog: ProcessCatalog.fromYaml([YAML]),
    tasks,
    audit: new FakeAuditSink(),
    clock: { now: () => new Date('2026-12-07T09:00:00Z'), nowMs: () => Date.parse('2026-12-07T09:00:00Z') },
  });
  const registry = new McpToolRegistry();
  publishControlTools(registry, { proposals: service, tasks: { list: (f) => service.listTasks(f) }, knowledge: { search: async () => [{ title: 'Urlop', snippet: 'Wniosek urlopowy.' }] } });
  const calls: unknown[] = [];
  const gw = new McpGateway({
    registry,
    clients: new InMemoryMcpClientStore([client({ rateLimitPerMin: 100, allowedTools: new Set(ALL) })]),
    counters: new InMemoryCounterStore({ now: () => new Date('2026-12-07T09:00:00Z') }),
    audit: new FakeAuditSink(),
    callAudit: { record: async (e) => void calls.push(e) },
  });
  return { gw, registry, processes, state, service, tasks, manifests };
}

describe('mcp-control-tools: tylko draft + approval', () => {
  it('rejestr: narzedzie sterujace bez draftOnly/requiresApproval nie przechodzi; publish nadal tylko readOnly', () => {
    const reg = new McpToolRegistry();
    const base = { name: 'x_tool', description: 'x', inputSchema: { type: 'object' }, handler: async () => [] };
    expect(() => reg.publishDraft({ ...base, readOnly: false })).toThrow(McpPublishError);
    expect(() => reg.publishDraft({ ...base, readOnly: true, draftOnly: true, requiresApproval: true })).toThrow(McpPublishError);
    expect(() => reg.publish({ ...base, readOnly: false, draftOnly: true, requiresApproval: true })).toThrow(McpPublishError);
    expect(setup().registry.list().map((t) => t.name).sort()).toEqual([...ALL].sort());
  });
  it('processes_start sklada szkic i NIE startuje instancji; powtorka = ten sam wniosek', async () => {
    const s = setup();
    const r = await s.gw.call(FP_A, 'processes_start', { process: 'collections' }, 'cid');
    expect(r.ok && r.items[0]).toMatch(/Szkic zapisany/);
    await s.gw.call(FP_A, 'processes_start', { process: 'collections' }, 'cid');
    expect(s.processes.instances).toHaveLength(0);
    expect(s.state.proposals.size).toBe(1);
    expect([...s.state.proposals.values()][0]?.status).toBe('pending_approval');
  });
  it('agents_register_manifest: zly manifest = szkic odrzucony, nic nie zapisane; poprawny = wniosek', async () => {
    const s = setup();
    const bad = await s.gw.call(FP_A, 'agents_register_manifest', { manifest: { name: 'x' } }, 'cid');
    expect(bad.ok && bad.items[0]).toMatch(/odrzucony/);
    expect(s.state.proposals.size).toBe(0);
    const good = await s.gw.call(
      FP_A,
      'agents_register_manifest',
      { manifest: { api_version: 'v1alpha1', name: 'demo-agent', role: 'Demo', max_autonomy: 1, skill_version_ids: ['00000000-0000-4000-8000-000000000001'], tools: ['query_domain'] } },
      'cid',
    );
    expect(good.ok && good.items[0]).toMatch(/Szkic zapisany/);
    expect(await s.manifests.get('demo-agent')).toBeUndefined();
  });
  it('agents_create i klient bez uprawnien do narzedzia: FORBIDDEN', async () => {
    const s = setup();
    const r = await s.gw.call(FP_A, 'agents_create', { manifest_name: 'demo-agent', job_title: 'A' }, 'cid');
    expect(r.ok && r.items[0]).toMatch(/NOT_FOUND|Szkic/);
    const denied = await s.gw.call(FP_A, 'nieznane_narzedzie', {}, 'cid');
    expect(denied.ok).toBe(false);
  });
  it('tasks_list i knowledge_query zwracaja dane tylko do odczytu', async () => {
    const s = setup();
    s.tasks.tasks.push({ id: 't1', instance_id: 'i1', agent_id: null, type: 'a.b', state: 'queued', taint: 'internal', available_at: '2026-12-07T09:00:00.000Z', attempts: 0, payload: { x: 1 } });
    const t = await s.gw.call(FP_A, 'tasks_list', { status: 'pending' }, 'cid');
    expect(t.ok && t.items[0]).toContain('a.b queued');
    const k = await s.gw.call(FP_A, 'knowledge_query', { query: 'urlop' }, 'cid');
    expect(k.ok && k.items[0]).toContain('Urlop');
    const badArgs = await s.gw.call(FP_A, 'tasks_list', { status: 'zly' }, 'cid');
    expect(badArgs.ok).toBe(false);
  });
});

describe('mcp-control-tools: flaga ACOS_MCP_CONTROL_TOOLS_ENABLED', () => {
  const deps = { proposals: { propose: async () => ({ id: 'p1', status: 'pending_approval' }) as never }, tasks: { list: async () => ({ items: [] }) }, knowledge: { search: async () => [] } };
  it('domyslnie wylaczona: rejestr pusty (brak flagi, 0, true)', () => {
    for (const env of [{}, { ACOS_MCP_CONTROL_TOOLS_ENABLED: '0' }, { ACOS_MCP_CONTROL_TOOLS_ENABLED: 'true' }]) {
      const reg = new McpToolRegistry();
      expect(registerControlToolsIfEnabled(reg, env, deps)).toEqual([]);
      expect(reg.list()).toEqual([]);
    }
  });
  it('=1: publikuje komplet narzedzi (sterujace tylko jako draftOnly + requiresApproval)', () => {
    const reg = new McpToolRegistry();
    expect(registerControlToolsIfEnabled(reg, { ACOS_MCP_CONTROL_TOOLS_ENABLED: '1' }, deps).sort()).toEqual([...ALL].sort());
    for (const t of createControlTools(deps).filter((x) => !x.readOnly)) expect([t.draftOnly, t.requiresApproval]).toEqual([true, true]);
  });
});
