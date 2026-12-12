// W6: narzedzia sterujace MCP nad plaszczyzna REST (manifesty, agenci, procesy, zadania, wiedza).
// Zapis = tylko szkic (wniosek pending_approval, decyzja czlowieka przez REST); odczyt = tylko zadania i wiedza.
import { randomUUID } from 'node:crypto';
import { ControlPlaneError, type Actor, type ProposalRecord, type TaskFilter, type TaskView } from '@acos/core/control-plane/index';
import type { McpResultItem, McpToolDefinition, McpToolRegistry } from './index.js';

export interface ControlToolsDeps {
  proposals: { propose(actor: Actor, kind: 'manifest_register' | 'agent_create' | 'process_start', payload: unknown, cid: string): Promise<ProposalRecord> };
  tasks: { list(f: TaskFilter): Promise<{ items: TaskView[] }> };
  /** Wyszukiwanie wiedzy z ACL egzekwowanym po stronie portu (dla podmiotu = klient MCP). */
  knowledge: { search(q: string, limit: number, clientId: string): Promise<{ title: string; snippet: string }[]> };
}

const self = (clientId: string): McpResultItem['acl'] => [{ subjectType: 'agent', subjectId: clientId, permission: 'read' }];
const obj = (properties: Record<string, unknown>, required: string[]): Record<string, unknown> => ({ type: 'object', properties, required, additionalProperties: false });

function draftTool(
  name: string,
  description: string,
  inputSchema: Record<string, unknown>,
  kind: 'manifest_register' | 'agent_create' | 'process_start',
  deps: ControlToolsDeps,
  payloadOf: (args: Record<string, unknown>) => unknown,
): McpToolDefinition {
  return {
    name,
    description: `${description} Tryb: tylko szkic, wymaga zatwierdzenia czlowieka; nic nie jest wykonywane.`,
    inputSchema,
    readOnly: false,
    draftOnly: true,
    requiresApproval: true,
    async handler(args, ctx) {
      try {
        const p = await deps.proposals.propose({ kind: 'mcp', id: ctx.clientId }, kind, payloadOf(args), randomUUID());
        return [{ text: `Szkic zapisany (wniosek ${p.id}, status ${p.status}). Czeka na decyzje czlowieka.`, acl: self(ctx.clientId) }];
      } catch (e) {
        if (e instanceof ControlPlaneError) return [{ text: `Szkic odrzucony (${e.error.code}): ${e.error.message}`, acl: self(ctx.clientId) }];
        throw e;
      }
    },
  };
}

export function createControlTools(deps: ControlToolsDeps): McpToolDefinition[] {
  const draftTools = [
    draftTool('agents_register_manifest', 'Sklada szkic rejestracji manifestu agenta.', obj({ manifest: { type: 'object' } }, ['manifest']), 'manifest_register', deps, (a) => a['manifest']),
    draftTool(
      'agents_create',
      'Sklada szkic powolania agenta z istniejacego manifestu.',
      obj(
        {
          manifest_name: { type: 'string', minLength: 3, maxLength: 62 },
          manifest_version: { type: 'integer', minimum: 1 },
          job_title: { type: 'string', minLength: 1, maxLength: 120 },
          department: { type: 'string', minLength: 2, maxLength: 48 },
          style: { type: 'object' },
          mode: { type: 'string', enum: ['draft', 'approval'] },
        },
        ['manifest_name', 'job_title'],
      ),
      'agent_create',
      deps,
      (a) => a,
    ),
    draftTool('processes_start', 'Sklada szkic startu instancji procesu z processes/*.yaml.', obj({ process: { type: 'string', minLength: 2, maxLength: 61 }, entity_ref: { type: 'string', minLength: 1, maxLength: 200 } }, ['process']), 'process_start', deps, (a) => a),
  ];
  const readTools: McpToolDefinition[] = [
    {
      name: 'tasks_list',
      description: 'Lista zadan z kolejki (bez tresci zadan): filtr po statusie, limit.',
      inputSchema: obj({ status: { type: 'string', enum: ['pending', 'queued', 'running', 'done', 'failed'] }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, []),
      readOnly: true,
      async handler(args, ctx) {
        const st = args['status'];
        const state = st === undefined ? undefined : st === 'pending' ? 'queued' : (st as TaskView['state']);
        const r = await deps.tasks.list({ ...(state ? { state } : {}), limit: typeof args['limit'] === 'number' ? args['limit'] : 20 });
        return r.items.map((t) => ({ text: `${t.id} ${t.type} ${t.state} agent=${t.agent_id ?? '-'} od ${t.available_at}`, acl: self(ctx.clientId) }));
      },
    },
    {
      name: 'knowledge_query',
      description: 'Wyszukuje w bazie wiedzy (ACL i taint egzekwowane przez port wyszukiwania).',
      inputSchema: obj({ query: { type: 'string', minLength: 1, maxLength: 500 }, limit: { type: 'integer', minimum: 1, maximum: 20 } }, ['query']),
      readOnly: true,
      async handler(args, ctx) {
        const hits = await deps.knowledge.search(String(args['query']), typeof args['limit'] === 'number' ? args['limit'] : 10, ctx.clientId);
        return hits.map((h) => ({ text: `${h.title}: ${h.snippet}`, acl: self(ctx.clientId) }));
      },
    },
  ];
  return [...draftTools, ...readTools];
}

/** Publikuje komplet narzedzi: sterujace przez `publishDraft`, odczytowe przez `publish`. */
export function publishControlTools(registry: McpToolRegistry, deps: ControlToolsDeps): string[] {
  const tools = createControlTools(deps);
  for (const t of tools) {
    if (t.draftOnly) registry.publishDraft(t);
    else registry.publish(t);
  }
  return tools.map((t) => t.name);
}

/** Flaga wlaczajaca narzedzia sterujace w serwerze MCP; tylko jawne `=1`, domyslnie wylaczone. */
export const MCP_CONTROL_TOOLS_FLAG = 'ACOS_MCP_CONTROL_TOOLS_ENABLED';

/**
 * Punkt wpiecia w serwer MCP: publikuje narzedzia sterujace tylko przy fladze `ACOS_MCP_CONTROL_TOOLS_ENABLED=1`.
 * Bez flagi rejestr zostaje bez zmian (zwraca []). Model uprawnien bez zmian: szkice + zatwierdzenie czlowieka,
 * deny by default (klient musi miec narzedzie w allowedTools), audyt wywolan w McpGateway.
 */
export function registerControlToolsIfEnabled(registry: McpToolRegistry, env: Record<string, string | undefined>, deps: ControlToolsDeps): string[] {
  if (env[MCP_CONTROL_TOOLS_FLAG] !== '1') return [];
  return publishControlTools(registry, deps);
}
