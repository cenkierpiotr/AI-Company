import { parseSkillManifest, type SkillManifest } from '@acos/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { FakeClock } from '@acos/testing';
import { afterEach, describe, expect, it } from 'vitest';
import {
  EmptyVectorIndex,
  ServiceTokenRegistry,
  TaskStepReporter,
  startMcpHttpServer,
  type McpHttpOptions,
  type McpHttpServer,
  InMemoryTaskOwnership,
} from '../../src/mcp/index.js';
import { InMemorySkillRegistryStore, SkillRegistry, type SkillPackage } from '../../src/skills/registry.js';
import { AGENT, RecordingPublisher, TASK } from './helpers.js';

// M2-H1: e2e w pamieci. Prawdziwy SkillRegistry (ToolAccessSource) -> transport HTTP -> klient MCP.
// Agent widzi i moze wywolac wylacznie narzedzia z manifestow AKTYWNYCH skilli z waznym przegladem.

const TOKEN = 'e'.repeat(40);
const NOW = new Date('2026-12-01T10:00:00Z');
let srv: McpHttpServer | undefined;
afterEach(async () => {
  await srv?.close();
  srv = undefined;
});

const manifest = (over: Record<string, unknown>): SkillManifest =>
  parseSkillManifest({
    api_version: 'v1alpha1', name: 'skill', version: '1.0.0', max_autonomy: 2, role: 'Rola testowa',
    max_taint: 'internal', risk_class: 'medium', legal_basis: 'art. 6 ust. 1 lit. b RODO', owner: 'jan.kowalski', ...over,
  });
const pkg = (m: SkillManifest): SkillPackage => ({ manifest: m, content: `tresc ${m.name}`, hasEvalTests: true, testsRef: 'ci' });

async function rig() {
  const store = new InMemorySkillRegistryStore();
  const clock = new FakeClock(NOW);
  const registry = new SkillRegistry(store, { clock, majorMigrationConsent: async () => true });
  const add = async (m: SkillManifest, status: 'active' | 'draft' | 'retired') => {
    const r = await registry.install(pkg(m), null);
    if (!r.ok) throw new Error('instalacja powinna przejsc');
    await store.updateSkillStatus(r.skill.id, status);
    return r.skill.id;
  };
  const publisher = new RecordingPublisher();
  let n = 0;
  const newId = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const start = async (extra: Partial<McpHttpOptions> = {}) => {
    srv = await startMcpHttpServer({
      host: '127.0.0.1', port: 0,
      tokens: new ServiceTokenRegistry({ [AGENT]: TOKEN }),
      tools: {
        clock, newId, instance: 'acme', namedQueries: {}, vectorIndex: new EmptyVectorIndex(), intents: publisher,
        approvals: { request: async () => ({ approvalId: newId() }) }, kpi: { record: async () => undefined },
      },
      steps: new TaskStepReporter({ publisher, clock, newId, instance: 'acme', tasks: new InMemoryTaskOwnership({ [TASK]: AGENT }) }),
      access: registry,
      ...extra,
    });
    const client = new Client({ name: 't', version: '0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${srv.port}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${TOKEN}` } },
      }),
    );
    return client;
  };
  return { store, registry, add, start };
}

describe('filtr narzedzi MCP podpiety do SkillRegistry (M2-H1)', () => {
  it('agent bez skilli widzi pusta liste narzedzi (fail closed)', async () => {
    const r = await rig();
    const c = await r.start();
    expect((await c.listTools()).tools).toEqual([]);
    await c.close();
  });

  it('agent widzi tylko narzedzia z manifestow aktywnych skilli, a wywolanie spoza karty to FORBIDDEN', async () => {
    const r = await rig();
    const a = await r.add(manifest({ name: 'skill-a', tools: ['query_domain', 'execute_safe_sql'] }), 'active');
    const b = await r.add(manifest({ name: 'skill-b', tools: ['record_kpi_metric'] }), 'draft');
    const c = await r.add(manifest({ name: 'skill-c', tools: ['vector_search'] }), 'retired');
    r.store.agentSkills.set(AGENT, [a, b, c]);
    const client = await r.start();
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(['query_domain']);
    const denied = (await client.callTool({ name: 'record_kpi_metric', arguments: {} })) as { isError?: boolean; content: unknown };
    expect(denied.isError).toBe(true);
    expect(JSON.stringify(denied.content)).toContain('FORBIDDEN');
    await client.close();
  });

  it('aktywacja kolejnego skilla rozszerza liste bez restartu serwera', async () => {
    const r = await rig();
    const a = await r.add(manifest({ name: 'skill-a', tools: ['query_domain'] }), 'active');
    const b = await r.add(manifest({ name: 'skill-b', tools: ['record_kpi_metric'] }), 'draft');
    r.store.agentSkills.set(AGENT, [a, b]);
    const client = await r.start();
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(['query_domain']);
    await r.store.updateSkillStatus(b, 'active');
    expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual(['query_domain', 'record_kpi_metric']);
    await client.close();
  });

  it('startMcpHttpServer bez access odmawia startu (nie wystawia pelnej listy)', async () => {
    const r = await rig();
    await expect(r.start({ access: undefined as never })).rejects.toThrow(/access/);
  });
});
