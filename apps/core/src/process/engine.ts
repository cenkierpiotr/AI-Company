import type { Clock, Envelope, ProcessStep } from '@acos/contracts';
import { SERVICE_MANIFEST_NAME } from '@acos/db';
import { randomUUID } from 'node:crypto';
import type { AuditPool } from '../audit/pool.js';
import type { InboxSink } from '../policy/engine.js';
import type { NightModeSettings } from '../settings/night-mode.js';
import { addWorkingTime } from '../time/timers.js';
import { withSpan } from '../telemetry/tracing.js';
import { poolDecision, type ServicePoolPolicy } from './pool-policy.js';
import { deterministicInstanceId, isGraphDefinition, type WorkflowRuntime } from './workflow.js';

export const MAX_CAUSATION_DEPTH = 5;
export const PROCESS_CONSUMER_SCOPE = 'consumer:process-engine';

export interface AssignTaskStep {
  kind: 'assign_task';
  agent_id: string;
  task_type: string;
}
export interface ProcessDefinition {
  id: string;
  name: string;
  dsl: { trigger: { event_type: string }; steps: AssignTaskStep[] };
}

export interface NewTask {
  agentId: string;
  type: string;
  taint: 'trusted' | 'internal' | 'untrusted';
  availableAt: Date;
  payload: Record<string, unknown>;
}

export interface ProcessStore {
  definitions(): Promise<ProcessDefinition[]>;
  // Atomowo: zajęcie klucza (zdarzenie, definicja), instancja i zadania. Powtórka = 'duplicate'.
  start(input: { eventId: string; correlationId: string; definition: ProcessDefinition; tasks: NewTask[] }): Promise<'created' | 'duplicate'>;
}

export class InMemoryProcessStore implements ProcessStore {
  readonly instances: Array<{ id: string; definitionId: string; correlationId: string }> = [];
  readonly tasks: NewTask[] = [];
  private readonly claimed = new Set<string>();
  constructor(private readonly defs: ProcessDefinition[] = []) {}
  async definitions(): Promise<ProcessDefinition[]> {
    return this.defs;
  }
  async start(i: { eventId: string; correlationId: string; definition: ProcessDefinition; tasks: NewTask[] }): Promise<'created' | 'duplicate'> {
    const key = `${i.eventId}:${i.definition.id}`;
    if (this.claimed.has(key)) return 'duplicate';
    this.claimed.add(key);
    this.instances.push({ id: randomUUID(), definitionId: i.definition.id, correlationId: i.correlationId });
    this.tasks.push(...i.tasks);
    return 'created';
  }
}

export interface PoolDeniedInfo {
  processName: string;
  logicalAgentId: string;
  taskType: string;
  reason: string;
  /** Kod powodu bez spacji (do meta audytu). */
  reasonCode: string;
}

export class PgProcessStore implements ProcessStore {
  /**
   * policy: polityka puli agenta serwisowego (P1-F). Bez niej pula jest zamknieta: zadania agentow bez rekordu w `agents` zostaja queued.
   * onPoolDenied: wywolywane PRZED COMMIT, w transakcji startu (drugi argument = klient tx), dla kazdego zadania zatrzymanego poza pula.
   * Blad audytu wycofuje start instancji (fail closed): brak skutku bez sladu.
   */
  constructor(
    private readonly pool: AuditPool,
    private readonly opts: { policy?: ServicePoolPolicy; onPoolDenied?: (i: PoolDeniedInfo, tx: unknown) => Promise<void> | void } = {},
  ) {}

  async definitions(): Promise<ProcessDefinition[]> {
    const { rows } = await this.pool.query('SELECT id, name, dsl FROM process_definitions WHERE is_active ORDER BY name, version');
    return (rows as Array<{ id: string; name: string; dsl: ProcessDefinition['dsl'] }>).map((r) => ({ id: r.id, name: r.name, dsl: r.dsl }));
  }

  async start(i: { eventId: string; correlationId: string; definition: ProcessDefinition; tasks: NewTask[] }): Promise<'created' | 'duplicate'> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const instanceId = randomUUID();
      const claim = (
        await client.query('SELECT result_ref, created FROM acos_idempotency_claim($1, $2, $3)', [
          PROCESS_CONSUMER_SCOPE,
          `${i.eventId}:${i.definition.id}`,
          instanceId,
        ])
      ).rows[0] as { created: boolean };
      if (!claim.created) {
        await client.query('ROLLBACK');
        return 'duplicate';
      }
      await client.query(
        `INSERT INTO process_instances (id, definition_id, status, context, correlation_id) VALUES ($1, $2, 'running', $3::jsonb, $4)`,
        [instanceId, i.definition.id, JSON.stringify({ event_id: i.eventId }), i.correlationId],
      );
      const denied: PoolDeniedInfo[] = [];
      for (const t of i.tasks) {
        const decision = poolDecision(this.opts.policy, i.definition.name, t.agentId);
        const own = (await client.query('SELECT 1 FROM agents WHERE id = $1::uuid', [t.agentId])).rows.length > 0;
        const held = !decision.allowed && !own;
        const reason = decision.allowed ? '' : decision.reason;
        const reasonCode = decision.allowed ? '' : decision.code;
        if (held) denied.push({ processName: i.definition.name, logicalAgentId: t.agentId, taskType: t.type, reason, reasonCode });
        await client.query(
          // P0-2: agent z procesu (agentIdFromName) bez wlasnego rekordu w agents trafia do puli agenta serwisowego
          // (manifest acos-agent-worker), ktory realnie wykonuje zadania; nazwa logicznego agenta zostaje w payload.assigned_agent_id.
          `INSERT INTO tasks (instance_id, agent_id, type, payload, taint, available_at)
           VALUES ($1,
             COALESCE(
               (SELECT id FROM agents WHERE id = $2::uuid),
               (SELECT a.id FROM agents a JOIN agent_manifests m ON m.id = a.manifest_id WHERE m.name = $7 AND a.status = 'active' AND $8::boolean ORDER BY a.id LIMIT 1),
               $2::uuid),
             $3, $4::jsonb || jsonb_build_object('assigned_agent_id', ($2::uuid)::text) || CASE WHEN $9::text <> '' THEN jsonb_build_object('pool_hold_reason', $9::text) ELSE '{}'::jsonb END, $5, $6::timestamptz)`,
          [instanceId, t.agentId, t.type, JSON.stringify(t.payload), t.taint, t.availableAt.toISOString(), SERVICE_MANIFEST_NAME, decision.allowed, held ? reason : ''],
        );
      }
      // Audyt w tej samej transakcji co skutek: blad zapisu audytu => ROLLBACK (catch nizej), bez cichej utraty sladu.
      for (const d of denied) await this.opts.onPoolDenied?.(d, client);
      await client.query('COMMIT');
      return 'created';
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }
}

export interface ProcessEngineDeps {
  store: ProcessStore;
  inbox: InboxSink;
  clock: Clock;
  nightMode?: NightModeSettings;
  /** Silnik DAG (W7). Wymagany tylko dla definicji grafowych; proste lancuchy assign_task ida starsza sciezka. */
  workflow?: WorkflowRuntime;
}

export type HandleResult = { status: 'created' | 'duplicate' | 'no_match' | 'depth_exceeded' };

/** Definicje grafowe (DSL v2) trzymaja w dsl.steps kroki szersze niz AssignTaskStep; typ v0 zostaje dla zgodnosci. */
function graphSteps(d: ProcessDefinition): ProcessStep[] {
  return d.dsl.steps as unknown as ProcessStep[];
}

function matches(trigger: string, type: string): boolean {
  return trigger.endsWith('.*') ? type.startsWith(trigger.slice(0, -1)) : trigger === type;
}

// Konsument evt.*: dla każdej pasującej definicji tworzy instancję i zadania (at-least-once, idempotentnie).
export class ProcessEngine {
  constructor(private readonly deps: ProcessEngineDeps) {}

  handle(env: Envelope): Promise<HandleResult> {
    return withSpan('process.handle', { correlationId: env.correlation_id, attributes: { 'acos.event_type': env.type } }, () => this.handleUntraced(env));
  }

  private async handleUntraced(env: Envelope): Promise<HandleResult> {
    if (env.causation_depth > MAX_CAUSATION_DEPTH) {
      await this.deps.inbox.enqueue({
        intentId: env.intent_id,
        agentId: env.actor.id,
        type: 'depth_exceeded',
        requiresContentPreview: false,
      });
      return { status: 'depth_exceeded' };
    }
    const defs = (await this.deps.store.definitions()).filter((d) => matches(d.dsl.trigger.event_type, env.type));
    if (defs.length === 0) return { status: 'no_match' };
    const now = this.deps.clock.now();
    const availableAt = this.deps.nightMode?.enabled ? addWorkingTime(now, 0, this.deps.nightMode) : now;
    let created = false;
    for (const definition of defs) {
      if (isGraphDefinition(graphSteps(definition))) {
        if (!this.deps.workflow) throw new Error(`definicja ${definition.name} wymaga silnika DAG (workflow)`);
        const r = await this.deps.workflow.start(
          {
            instanceId: deterministicInstanceId(env.id, definition.id),
            definitionId: definition.id,
            correlationId: env.correlation_id,
            context: { event_id: env.id, event_type: env.type, taint: env.taint.level },
          },
          graphSteps(definition),
        );
        if (r === 'created') created = true;
        continue;
      }
      const tasks: NewTask[] = definition.dsl.steps.map((s) => ({
        agentId: s.agent_id,
        type: s.task_type,
        taint: env.taint.level,
        availableAt,
        payload: { event_id: env.id, event_type: env.type },
      }));
      const r = await this.deps.store.start({ eventId: env.id, correlationId: env.correlation_id, definition, tasks });
      if (r === 'created') created = true;
    }
    return { status: created ? 'created' : 'duplicate' };
  }
}
