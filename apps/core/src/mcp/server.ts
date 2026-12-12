import { createError, toMcpResult } from '@acos/contracts';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ErrorCode,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { FORBIDDEN_TOOL_NAMES, notInCardError, type McpCatalog, type ToolAccessSource } from './pruning.js';
import { buildTools, type McpToolDeps } from './tools.js';



export interface McpServerOptions {
  /** Karta stanowiskowa agenta. Brak = bez prunowania (tylko testy i kontekst systemowy). */
  access?: ToolAccessSource;
  catalog?: McpCatalog;
}

export function createMcpServer(deps: McpToolDeps, ctx: { agentId: string }, opts: McpServerOptions = {}): Server {
  const tools = buildTools(deps);
  for (const t of tools) {
    if ((FORBIDDEN_TOOL_NAMES as readonly string[]).includes(t.name)) {
      throw new Error(`Zakazane narzędzie MCP: ${t.name}`);
    }
  }
  const byName = new Map(tools.map((t) => [t.name, t]));
  const server = new Server({ name: 'acos-core-mcp', version: '0.0.0' }, {
    capabilities: { tools: {}, ...(opts.access ? { resources: {}, prompts: {} } : {}) },
  });
  const allowedTools = async (): Promise<ReadonlySet<string> | null> =>
    opts.access ? (await opts.access.access(ctx.agentId)).tools : null;
  const catalog: McpCatalog = opts.catalog ?? { resources: [], prompts: [] };

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const allowed = await allowedTools();
    const visible = allowed ? tools.filter((t) => allowed.has(t.name)) : tools;
    return {
    tools: visible.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: z.toJSONSchema(t.schema, { io: 'input' }) as { type: 'object'; [k: string]: unknown },
      _meta: { acos: t.meta },
    })),
    };
  });

  if (opts.access) {
    const access = opts.access;
    server.setRequestHandler(ListResourcesRequestSchema, async () => {
      const a = await access.access(ctx.agentId);
      return {
        resources: catalog.resources
          .filter((r) => a.resources.has(r.uri))
          .map((r) => ({ uri: r.uri, name: r.name, mimeType: 'text/plain', _meta: { version: r.version, readOnly: true } })),
      };
    });
    server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
      const a = await access.access(ctx.agentId);
      const r = catalog.resources.find((x) => x.uri === req.params.uri);
      if (!r || !a.resources.has(r.uri)) {
        throw new McpError(ErrorCode.InvalidParams, JSON.stringify(notInCardError('zasób', req.params.uri, deps.newId())));
      }
      return { contents: [{ uri: r.uri, mimeType: 'text/plain', text: r.text }] };
    });
    server.setRequestHandler(ListPromptsRequestSchema, async () => {
      const a = await access.access(ctx.agentId);
      return {
        prompts: catalog.prompts
          .filter((p) => a.prompts.has(p.name))
          .map((p) => ({ name: p.name, description: p.description, _meta: { version: p.version } })),
      };
    });
    server.setRequestHandler(GetPromptRequestSchema, async (req) => {
      const a = await access.access(ctx.agentId);
      const p = catalog.prompts.find((x) => x.name === req.params.name);
      if (!p || !a.prompts.has(p.name)) {
        throw new McpError(ErrorCode.InvalidParams, JSON.stringify(notInCardError('prompt', req.params.name, deps.newId())));
      }
      return { description: p.description, messages: [{ role: 'user' as const, content: { type: 'text' as const, text: p.text } }] };
    });
  }

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const name = req.params.name;
    const tool = byName.get(name);
    const corr = deps.newId();
    const allowed = await allowedTools();
    if (allowed && !allowed.has(name)) return toMcpResult(notInCardError('narzędzie', name, corr));
    if (!tool) {
      return toMcpResult(createError({ code: 'NOT_FOUND', message: `Nieznane narzędzie: ${name}`, correlation_id: corr }));
    }
    const parsed = tool.schema.safeParse(req.params.arguments ?? {});
    if (!parsed.success) {
      return toMcpResult(
        createError({
          code: 'VALIDATION_FAILED',
          message: `Niepoprawne argumenty narzędzia ${name}.`,
          correlation_id: corr,
          field_errors: parsed.error.issues.map((i) => ({ field: i.path.join('.') || '(root)', message: i.message })),
        }),
      );
    }
    try {
      const out = await tool.run(parsed.data as never, ctx);
      if (!out.ok) return toMcpResult(out.error);
      return { content: [{ type: 'text' as const, text: JSON.stringify(out.body) }] };
    } catch {
      return toMcpResult(createError({ code: 'INTERNAL', message: `Błąd wewnętrzny narzędzia ${name}.`, correlation_id: corr }));
    }
  });
  return server;
}
