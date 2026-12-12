import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import {
  createMcpServer,
  pruneNames,
  type McpCatalog,
  type ToolAccess,
  type ToolAccessSource,
} from '../../src/mcp/index.js';
import { AGENT, makeHarness } from './helpers.js';

// M2-T10: agent widzi tylko narzędzia, zasoby i prompty z karty (manifestu). Zmiana karty działa bez restartu.

const CATALOG: McpCatalog = {
  resources: [
    { uri: 'acos://policy/faktury', name: 'Polityka faktur', version: '1.2.0', text: 'Treść polityki' },
    { uri: 'acos://policy/hr', name: 'Polityka HR', version: '1.0.0', text: 'Treść HR' },
  ],
  prompts: [
    { name: 'klasyfikacja-faktury', version: '2.0.0', description: 'Klasyfikacja', text: 'Sklasyfikuj fakturę' },
    { name: 'ocena-cv', version: '1.0.0', description: 'CV', text: 'Oceń CV' },
  ],
};

class MutableAccess implements ToolAccessSource {
  current: ToolAccess = { tools: new Set(), resources: new Set(), prompts: new Set() };
  async access(): Promise<ToolAccess> {
    return this.current;
  }
}

async function connect(access: ToolAccessSource) {
  const h = await makeHarness();
  const server = createMcpServer(h.deps, { agentId: AGENT }, { access, catalog: CATALOG });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 't', version: '0' });
  await client.connect(b);
  return { client, h };
}

describe('pruneNames', () => {
  it('zwraca tylko nazwy z zestawu dozwolonych', () => {
    expect(pruneNames(['a', 'b', 'c'], new Set(['b']))).toEqual(['b']);
    expect(pruneNames(['a'], new Set())).toEqual([]);
  });
});

describe('tools/list po prunowaniu', () => {
  it('agent bez karty nie widzi żadnego narzędzia (fail closed)', async () => {
    const { client } = await connect(new MutableAccess());
    expect((await client.listTools()).tools).toEqual([]);
  });

  it('widzi tylko narzędzia z manifestu, bez ukrytych', async () => {
    const acc = new MutableAccess();
    acc.current = { tools: new Set(['query_domain', 'record_kpi_metric']), resources: new Set(), prompts: new Set() };
    const { client } = await connect(acc);
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(['query_domain', 'record_kpi_metric']);
  });

  it('zmiana karty zmienia listę bez restartu serwera', async () => {
    const acc = new MutableAccess();
    acc.current = { tools: new Set(['query_domain']), resources: new Set(), prompts: new Set() };
    const { client } = await connect(acc);
    expect((await client.listTools()).tools).toHaveLength(1);
    acc.current = { tools: new Set(['query_domain', 'vector_search']), resources: new Set(), prompts: new Set() };
    expect((await client.listTools()).tools).toHaveLength(2);
  });

  it('wywołanie narzędzia spoza listy zwraca Actionable Error FORBIDDEN', async () => {
    const acc = new MutableAccess();
    acc.current = { tools: new Set(['query_domain']), resources: new Set(), prompts: new Set() };
    const { client } = await connect(acc);
    const r = (await client.callTool({ name: 'propose_intent', arguments: {} })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    expect(r.isError).toBe(true);
    expect(JSON.parse(r.content[0]!.text)).toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('resources/list i prompts/list', () => {
  it('filtruje zasoby i prompty wg manifestu, z wersjami', async () => {
    const acc = new MutableAccess();
    acc.current = {
      tools: new Set(),
      resources: new Set(['acos://policy/faktury']),
      prompts: new Set(['klasyfikacja-faktury']),
    };
    const { client } = await connect(acc);
    const res = await client.listResources();
    expect(res.resources.map((r) => r.uri)).toEqual(['acos://policy/faktury']);
    expect((res.resources[0]!._meta as { version: string }).version).toBe('1.2.0');
    const pr = await client.listPrompts();
    expect(pr.prompts.map((p) => p.name)).toEqual(['klasyfikacja-faktury']);
  });

  it('odczyt zasobu spoza karty jest odrzucony, z karty zwraca treść tylko do odczytu', async () => {
    const acc = new MutableAccess();
    acc.current = { tools: new Set(), resources: new Set(['acos://policy/faktury']), prompts: new Set() };
    const { client } = await connect(acc);
    const ok = await client.readResource({ uri: 'acos://policy/faktury' });
    expect(ok.contents[0]).toMatchObject({ text: 'Treść polityki' });
    await expect(client.readResource({ uri: 'acos://policy/hr' })).rejects.toThrow();
  });

  it('prompt spoza karty nie jest dostępny przez prompts/get', async () => {
    const acc = new MutableAccess();
    acc.current = { tools: new Set(), resources: new Set(), prompts: new Set(['klasyfikacja-faktury']) };
    const { client } = await connect(acc);
    const p = await client.getPrompt({ name: 'klasyfikacja-faktury' });
    expect(p.messages.length).toBe(1);
    await expect(client.getPrompt({ name: 'ocena-cv' })).rejects.toThrow();
  });
});
