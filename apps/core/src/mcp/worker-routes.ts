import { createError, toHttp, type ActionableError, type AuditSink } from '@acos/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { dispatchWorkerRequest, type WorkerDispatchDeps } from './http.js';
import type { ToolAccessSource } from './pruning.js';
import type { TaskOwnership } from './task-ownership.js';

export interface WorkerRoutesDeps extends WorkerDispatchDeps {
  /** Tozsamosc z JWT (TokenService); trasy przyjmuja wylacznie kind === 'service'. */
  authenticate(req: FastifyRequest): Promise<{ kind: string; agentId?: string } | undefined>;
  tasks: TaskOwnership;
  audit: AuditSink;
  systemActorId?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Identyfikatory zadan, na ktore wskazuja argumenty wywolan narzedzi (task_id i params.task_id) w zadaniu JSON-RPC. */
function toolCalls(body: unknown): { tool: string; taskIds: string[] }[] {
  const msgs = Array.isArray(body) ? body : [body];
  const out: { tool: string; taskIds: string[] }[] = [];
  for (const m of msgs) {
    const r = m as { method?: unknown; params?: { name?: unknown; arguments?: Record<string, unknown> } } | null;
    if (!r || typeof r !== 'object' || r.method !== 'tools/call') continue;
    const a = r.params?.arguments ?? {};
    const nested = a['params'] && typeof a['params'] === 'object' ? (a['params'] as Record<string, unknown>)['task_id'] : undefined;
    const ids = [a['task_id'], nested].filter((x): x is string => typeof x === 'string');
    out.push({ tool: typeof r.params?.name === 'string' ? r.params.name : 'unknown', taskIds: ids });
  }
  return out;
}

/**
 * Trasy workera w Fastify rdzenia (P0-2): POST /internal/task-step i POST /mcp.
 * JWT serwisowy (kind === 'service'), wlasnosc zadania (tasks.agent_id == agent z tokenu) i audyt; logika MCP i krokow
 * jest ta sama co w mcp/http.ts (dispatchWorkerRequest).
 */
export function registerWorkerRoutes(app: FastifyInstance, deps: WorkerRoutesDeps): void {
  const sys = deps.systemActorId ?? '00000000-0000-4000-8000-000000000001';
  const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
    const h = toHttp(e);
    return reply.code(h.status).headers(h.headers).send(h.body);
  };
  const err = (code: Parameters<typeof createError>[0]['code'], message: string) =>
    createError({ code, message, correlation_id: deps.tools.newId() });

  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<string | undefined> => {
    const who = await deps.authenticate(req);
    if (!who || who.kind !== 'service' || !who.agentId) {
      void send(reply, err('UNAUTHENTICATED', 'Brak lub niepoprawny token serwisowy.'));
      return undefined;
    }
    return who.agentId;
  };
  const denied = (agentId: string, taskId: string, tool: string): Promise<void> =>
    deps.audit.append({
      actor: { kind: 'system', id: sys },
      action: 'worker.task_access_denied',
      meta: { agent_id: agentId, task_id: taskId, kind: tool },
    });

  app.post('/internal/task-step', async (req, reply) => {
    const agentId = await guard(req, reply);
    if (!agentId) return reply;
    const taskId = (req.body as { task_id?: unknown } | null)?.task_id;
    const res = await dispatchRaw(agentId, '/internal/task-step', req, reply);
    // Odmowa wlasnosci (FORBIDDEN z TaskStepReporter) tez trafia do audytu.
    if (reply.statusCode === 403 && typeof taskId === 'string' && UUID_RE.test(taskId)) await denied(agentId, taskId, 'task_step');
    return res;
  });

  app.post('/mcp', async (req, reply) => {
    const agentId = await guard(req, reply);
    if (!agentId) return reply;
    for (const c of toolCalls(req.body)) {
      for (const taskId of c.taskIds) {
        const owner = UUID_RE.test(taskId) ? await deps.tasks.agentOf(taskId) : null;
        if (owner !== agentId) {
          if (UUID_RE.test(taskId)) await denied(agentId, taskId, c.tool);
          return send(reply, err('FORBIDDEN', 'Zadanie nie jest przypisane do tego agenta.'));
        }
      }
      await deps.audit.append({
        actor: { kind: 'agent', id: agentId },
        action: 'worker.tool_call',
        meta: { agent_id: agentId, kind: c.tool, ...(c.taskIds[0] ? { task_id: c.taskIds[0] } : {}) },
      });
    }
    return dispatchRaw(agentId, '/mcp', req, reply);
  });

  // Serwer bezstanowy: bez strumienia SSE i sesji.
  for (const method of ['get', 'delete'] as const) {
    app[method]('/mcp', async (req, reply) => {
      if (!(await guard(req, reply))) return reply;
      return reply.code(405).header('allow', 'POST').send();
    });
  }

  async function dispatchRaw(agentId: string, path: string, req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    // /internal/task-step zwraca JSON przez Fastify (bez hijack), /mcp pisze bezposrednio w strumien (transport SDK).
    if (path === '/internal/task-step') {
      const r = await deps.steps.report(agentId, req.body);
      if (!r.ok) return send(reply, r.error);
      return reply.code(202).send({ accepted: true });
    }
    reply.hijack();
    await dispatchWorkerRequest(deps, agentId, path, req.raw, reply.raw, req.body);
    return reply;
  }
}

/** Standardowa karta puli workera: 5 narzedzi MCP (worker i tak filtruje je allowlista ALLOWED_TOOLS po swojej stronie). */
export const SERVICE_POOL_TOOLS: readonly string[] = ['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric'];

/**
 * Agent serwisowy (manifest acos-agent-worker) nie ma skilli, wiec jego karta ze skill-registry jest pusta i kazde wywolanie
 * narzedzia konczylo by sie FORBIDDEN. Dla niego (i tylko dla niego) pusta karta zastepowana jest standardowa kartą puli;
 * pozostali agenci zachowuja karte z registry (fail closed).
 */
export function withServicePoolCard(
  inner: ToolAccessSource,
  isServiceAgent: (agentId: string) => Promise<boolean>,
): ToolAccessSource {
  return {
    access: async (agentId) => {
      const base = await inner.access(agentId);
      if (base.tools.size > 0 || !(await isServiceAgent(agentId))) return base;
      return { ...base, tools: new Set(SERVICE_POOL_TOOLS) };
    },
  };
}
