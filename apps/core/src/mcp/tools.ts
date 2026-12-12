import {
  IntentTypeSchema,
  checkPublishAllowed,
  createError,
  isKnownIntent,
  parseEnvelope,
  type ActionableError,
  type Clock,
  type Envelope,
} from '@acos/contracts';
import { z } from 'zod';

export interface ToolMeta {
  readOnly: boolean;
  idempotent: boolean;
  requiresApproval: boolean;
  compensatedBy: string | null;
}

export interface NamedQuery {
  description: string;
  params: z.ZodType<unknown>;
  /** Źródło taint wyniku (np. `system:db.tasks`, `external:inbox`). */
  taintSource: string;
  run(params: unknown, ctx: { agentId: string }): Promise<Record<string, unknown>[]>;
}

export interface VectorHit {
  id: string;
  score: number;
  text: string;
}
export interface VectorIndex {
  search(q: { query: string; domain?: string; limit: number; minSimilarity: number }): Promise<VectorHit[]>;
}
/** Kontrakt wyszukiwania wektorowego; indeks jest pusty do M5. */
export class EmptyVectorIndex implements VectorIndex {
  async search(): Promise<VectorHit[]> {
    return [];
  }
}

export type PublishOutcome = { ok: true } | { ok: false; reason: string };
export interface EnvelopePublisher {
  publish(subject: string, envelope: Envelope): Promise<PublishOutcome>;
}
export interface ApprovalPort {
  request(r: { agentId: string; taskId: string; reason: string; intentId?: string }): Promise<{ approvalId: string }>;
}
export interface KpiSink {
  record(m: { agentId: string; taskId: string; metric: string; value: number; unit: string; ts: Date }): Promise<void>;
}

export interface McpToolDeps {
  clock: Clock;
  newId: () => string;
  instance: string;
  namedQueries: Record<string, NamedQuery>;
  vectorIndex: VectorIndex;
  intents: EnvelopePublisher;
  approvals: ApprovalPort;
  kpi: KpiSink;
  /** F-33: opcjonalny trwaly magazyn ledgera taint (domyslnie pamiec procesu). */
  taintLedger?: TaintLedgerStore;
}

/** Port magazynu ledgera taint: tylko identyfikator agenta i kod zrodla (bez tresci i PII). */
export interface TaintLedgerStore {
  note(agentId: string, source: string, atMs: number): Promise<void>;
  /** Zrodla odczytane po `sinceMs` (starsze moga zostac usuniete). */
  live(agentId: string, sinceMs: number): Promise<string[]>;
}

export class MemoryTaintLedgerStore implements TaintLedgerStore {
  private readonly m = new Map<string, Map<string, number>>();
  async note(agentId: string, source: string, atMs: number): Promise<void> {
    const a = this.m.get(agentId) ?? new Map<string, number>();
    a.set(source, atMs);
    this.m.set(agentId, a);
  }
  async live(agentId: string, sinceMs: number): Promise<string[]> {
    const a = this.m.get(agentId);
    if (!a) return [];
    const out: string[] = [];
    for (const [src, at] of a) {
      if (at < sinceMs) a.delete(src);
      else out.push(src);
    }
    return out;
  }
}

export type ToolOutcome = { ok: true; body: Record<string, unknown> } | { ok: false; error: ActionableError };

export interface ToolDef {
  name: string;
  description: string;
  schema: z.ZodType<unknown>;
  meta: ToolMeta;
  run(args: never, ctx: { agentId: string }): Promise<ToolOutcome>;
}

/** Jak dlugo odczytane zrodlo taint skaza intencje agenta (15 min). */
export const TAINT_LEDGER_TTL_MS = 15 * 60 * 1000;

const LEDGERS = new WeakMap<McpToolDeps, TaintLedgerStore>();

export const KPI_METRICS = ['tokens_used', 'tool_calls', 'task_duration_ms', 'intents_proposed'] as const;

const ok = (body: Record<string, unknown>): ToolOutcome => ({ ok: true, body });
const urn = (id: string): string => `urn:uuid:${id}`;

export function buildTools(deps: McpToolDeps): ToolDef[] {
  const fail = (code: Parameters<typeof createError>[0]['code'], message: string, corr: string): ToolOutcome => ({
    ok: false,
    error: createError({ code, message, correlation_id: corr }),
  });

  const queryNames = Object.keys(deps.namedQueries);

  // Audyt F-02: rejestr zrodel taint po stronie serwera. Zrodla faktycznie odczytane przez agenta
  // (query_domain, vector_search) sa dolaczane do kazdej jego intencji przez TAINT_LEDGER_TTL_MS,
  // wiec agent nie moze pominac w deklaracji taint_sources zrodel untrusted (fail closed).
  // Rejestr zyje na deps (WeakMap), bo serwer MCP moze byc budowany per zadanie/sesja.
  // F-33: gdy deps.taintLedger (np. Postgres) jest ustawiony, rejestr jest trwaly i wspolny miedzy instancjami.
  const ledger: TaintLedgerStore = deps.taintLedger ?? LEDGERS.get(deps) ?? new MemoryTaintLedgerStore();
  LEDGERS.set(deps, ledger);
  const noteTaint = (agentId: string, source: string): Promise<void> => ledger.note(agentId, source, deps.clock.now().getTime());
  const ledgerSources = (agentId: string): Promise<string[]> =>
    ledger.live(agentId, deps.clock.now().getTime() - TAINT_LEDGER_TTL_MS);

  const queryDomain = {
    name: 'query_domain',
    description:
      `Nazwane zapytanie tylko do odczytu do danych domenowych (bez surowego SQL). Dostępne: ${queryNames.join(', ') || 'brak'}.`,
    schema: z.strictObject({ name: z.string().min(1).max(100), params: z.record(z.string(), z.unknown()).default({}) }),
    meta: { readOnly: true, idempotent: true, requiresApproval: false, compensatedBy: null },
    async run(a: { name: string; params: Record<string, unknown> }, ctx: { agentId: string }): Promise<ToolOutcome> {
      const q = Object.hasOwn(deps.namedQueries, a.name) ? deps.namedQueries[a.name] : undefined;
      if (!q) {
        return {
          ok: false,
          error: createError({
            code: 'VALIDATION_FAILED',
            message: `Nieznane zapytanie: ${a.name}`,
            correlation_id: deps.newId(),
            field_errors: [{ field: 'name', message: `Dozwolone: ${queryNames.join(', ')}` }],
          }),
        };
      }
      const p = q.params.safeParse(a.params);
      if (!p.success) {
        return {
          ok: false,
          error: createError({
            code: 'VALIDATION_FAILED',
            message: 'Niepoprawne parametry zapytania.',
            correlation_id: deps.newId(),
            field_errors: p.error.issues.map((i) => ({ field: ['params', ...i.path].join('.'), message: i.message })),
          }),
        };
      }
      const rows = await q.run(p.data, ctx);
      await noteTaint(ctx.agentId, q.taintSource);
      return ok({ rows, taint_source: q.taintSource });
    },
  };

  const vectorSearch = {
    name: 'vector_search',
    description: 'Wyszukiwanie semantyczne w bazie wiedzy (indeks pusty do M5).',
    schema: z.strictObject({
      query: z.string().min(1).max(2000),
      domain: z.string().min(1).max(100).optional(),
      limit: z.number().int().min(1).max(50).default(5),
      min_similarity: z.number().min(0).max(1).default(0.7),
    }),
    meta: { readOnly: true, idempotent: true, requiresApproval: false, compensatedBy: null },
    async run(a: { query: string; domain?: string; limit: number; min_similarity: number }, ctx: { agentId: string }): Promise<ToolOutcome> {
      const results = await deps.vectorIndex.search({
        query: a.query,
        ...(a.domain !== undefined ? { domain: a.domain } : {}),
        limit: a.limit,
        minSimilarity: a.min_similarity,
      });
      await noteTaint(ctx.agentId, 'system:vector_index');
      return ok({ results, taint_source: 'system:vector_index' });
    },
  };

  const proposeIntent = {
    name: 'propose_intent',
    description:
      'Zgłasza intencję (intent.*) do policy-engine. Agent nigdy nie publikuje cmd.*; decyzję o wykonaniu podejmuje policy-engine.',
    schema: z.strictObject({
      type: IntentTypeSchema.refine(isKnownIntent, 'Nieznany typ intencji'),
      task_id: z.uuid(),
      idempotency_key: z.string().min(1).max(200),
      taint_sources: z.array(z.string().min(1)).min(1),
      payload: z.record(z.string(), z.unknown()),
    }),
    meta: { readOnly: false, idempotent: true, requiresApproval: true, compensatedBy: null },
    async run(
      a: { type: string; task_id: string; idempotency_key: string; taint_sources: string[]; payload: Record<string, unknown> },
      ctx: { agentId: string },
    ): Promise<ToolOutcome> {
      const allowed = checkPublishAllowed('agent', a.type);
      if (!allowed.ok) return fail('FORBIDDEN', allowed.reason, a.task_id);
      const id = urn(deps.newId());
      const sources = [...new Set([...a.taint_sources, ...(await ledgerSources(ctx.agentId)), `agent:${ctx.agentId}`])];
      const envelope = parseEnvelope({
        id,
        instance: deps.instance,
        spec_version: '1',
        schema_version: '1.0.0',
        type: a.type,
        source: 'core.mcp',
        actor: { kind: 'agent', id: ctx.agentId },
        intent_id: id,
        causation_depth: 0,
        correlation_id: urn(a.task_id),
        causation_id: urn(a.task_id),
        idempotency_key: a.idempotency_key,
        ts: deps.clock.now().toISOString(),
        taint: { sources },
        payload: a.payload,
      });
      const res = await deps.intents.publish(a.type, envelope);
      if (!res.ok) return fail('UNAVAILABLE', `Publikacja intencji nieudana: ${res.reason}`, a.task_id);
      return ok({ intent_id: id.replace('urn:uuid:', ''), taint_level: envelope.taint.level });
    },
  };

  const requestApproval = {
    name: 'request_approval',
    description: 'Prosi człowieka o zatwierdzenie (Human Handoff) w ramach zadania.',
    schema: z.strictObject({
      task_id: z.uuid(),
      reason: z.string().min(1).max(500),
      intent_id: z.uuid().optional(),
    }),
    meta: { readOnly: false, idempotent: true, requiresApproval: false, compensatedBy: null },
    async run(a: { task_id: string; reason: string; intent_id?: string }, ctx: { agentId: string }): Promise<ToolOutcome> {
      const r = await deps.approvals.request({
        agentId: ctx.agentId,
        taskId: a.task_id,
        reason: a.reason,
        ...(a.intent_id !== undefined ? { intentId: a.intent_id } : {}),
      });
      return ok({ approval_id: r.approvalId });
    },
  };

  const recordKpi = {
    name: 'record_kpi_metric',
    description: `Zapisuje metrykę KPI zadania. Dozwolone metryki: ${KPI_METRICS.join(', ')}.`,
    schema: z.strictObject({
      task_id: z.uuid(),
      metric: z.enum(KPI_METRICS),
      value: z.number().finite(),
      unit: z.string().min(1).max(20),
    }),
    meta: { readOnly: false, idempotent: false, requiresApproval: false, compensatedBy: null },
    async run(a: { task_id: string; metric: string; value: number; unit: string }, ctx: { agentId: string }): Promise<ToolOutcome> {
      await deps.kpi.record({
        agentId: ctx.agentId,
        taskId: a.task_id,
        metric: a.metric,
        value: a.value,
        unit: a.unit,
        ts: deps.clock.now(),
      });
      return ok({ recorded: true });
    },
  };

  return [queryDomain, vectorSearch, proposeIntent, requestApproval, recordKpi] as unknown as ToolDef[];
}
