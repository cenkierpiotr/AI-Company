import type { Clock, Envelope, ProcessStep } from '@acos/contracts';
import type { AuditPool } from '../audit/pool.js';
import { ProcessEventConsumer, type EventHandlerLike, type EventLogger, type EventSource } from './event-consumer.js';
import type { ProcessDefinition } from './engine.js';
import { PgWorkflowStore, WorkflowRuntime, type StepExecutors, type WorkflowStore } from './workflow.js';

type Env = Record<string, string | undefined>;

/** Silnik DAG (W7) domyslnie WYLACZONY: tylko jawne ACOS_WORKFLOW_ENABLED=1 (ADR-0023). */
export const isWorkflowEnabled = (env: Env): boolean => env['ACOS_WORKFLOW_ENABLED'] === '1';

/**
 * Tryb draft (jedyny): kroki nic nie wykonuja na zewnatrz. assign_task i request_approval zostaja w stanie
 * oczekiwania do `runtime.complete`/`fail` (decyzja czlowieka), call_domain zwraca znacznik szkicu bez PII,
 * kompensacja jest bezskuteczna. Tryb live wymaga osobnej zmiany (porty domen) i nie jest tu podlaczony.
 */
export function draftExecutors(): StepExecutors {
  return {
    assignTask: async () => undefined,
    requestApproval: async () => undefined,
    callDomain: async () => ({ draft: true }),
    compensate: async () => undefined,
  };
}

export interface WorkflowWiring {
  pool: AuditPool;
  clock: Clock;
  env: Env;
  /** Aktywne definicje procesow (zrodlo krokow DSL po id definicji). */
  definitions: () => Promise<ReadonlyArray<Pick<ProcessDefinition, 'id' | 'dsl'>>>;
  store?: WorkflowStore;
  executors?: StepExecutors;
}

/**
 * Konsument zdarzen evt.* -> ProcessEngine (luka 2 z audytu 07.12) domyslnie WYLACZONY: wymaga DWOCH jawnych flag,
 * ACOS_WORKFLOW_ENABLED=1 (silnik DAG) i ACOS_PROCESS_CONSUMER_ENABLED=1 (subskrypcja NATS).
 */
export const isProcessConsumerEnabled = (env: Env): boolean => isWorkflowEnabled(env) && env['ACOS_PROCESS_CONSUMER_ENABLED'] === '1';

export interface ProcessConsumerWiring {
  env: Env;
  engine: EventHandlerLike;
  /** Zrodlo zdarzen: w core NATS (createNatsEventSource), w testach fake. Wolane tylko gdy flagi wlaczone. */
  source: () => Promise<EventSource>;
  logger: EventLogger;
  onEvent?: (env: Envelope) => Promise<void>;
}

/** Tworzy i uruchamia konsumenta; undefined gdy flagi wylaczone (wtedy zrodlo nie jest nawet tworzone). */
export async function startProcessConsumer(w: ProcessConsumerWiring): Promise<ProcessEventConsumer | undefined> {
  if (!isProcessConsumerEnabled(w.env)) return undefined;
  const consumer = new ProcessEventConsumer({
    source: await w.source(),
    engine: w.engine,
    logger: w.logger,
    ...(w.onEvent ? { onEvent: w.onEvent } : {}),
  });
  void consumer.run().catch((e) => w.logger.error(`process-consumer: ${e instanceof Error ? e.message : String(e)}`));
  return consumer;
}

export function createWorkflow(w: WorkflowWiring): { runtime: WorkflowRuntime } | undefined {
  if (!isWorkflowEnabled(w.env)) return undefined;
  return {
    runtime: new WorkflowRuntime({
      store: w.store ?? new PgWorkflowStore(w.pool),
      clock: w.clock,
      executors: w.executors ?? draftExecutors(),
      steps: async (id) => {
        const d = (await w.definitions()).find((x) => x.id === id);
        return d ? (d.dsl.steps as unknown as ProcessStep[]) : undefined;
      },
    }),
  };
}
