import {
  EVT_TASK_STEP,
  TaskStepPayloadSchema,
  checkPublishAllowed,
  createError,
  parseEnvelope,
  type ActionableError,
  type Clock,
} from '@acos/contracts';
import type { TaskOwnership } from './task-ownership.js';
import type { EnvelopePublisher } from './tools.js';

export type StepResult = { ok: true } | { ok: false; error: ActionableError };

/** Emiter evt.task.step: worker zgłasza krok do core, core publikuje zdarzenie z aktorem z tokenu. */
export class TaskStepReporter {
  constructor(
    private readonly o: { publisher: EnvelopePublisher; clock: Clock; newId: () => string; instance: string; tasks: TaskOwnership },
  ) {}

  async report(agentId: string, raw: unknown): Promise<StepResult> {
    const corr = this.o.newId();
    const p = TaskStepPayloadSchema.safeParse(raw);
    if (!p.success) {
      return {
        ok: false,
        error: createError({
          code: 'VALIDATION_FAILED',
          message: 'Niepoprawny krok zadania.',
          correlation_id: corr,
          field_errors: p.error.issues.map((i) => ({ field: i.path.join('.') || '(root)', message: i.message })),
        }),
      };
    }
    const allowed = checkPublishAllowed('agent', EVT_TASK_STEP);
    if (!allowed.ok) return { ok: false, error: createError({ code: 'FORBIDDEN', message: allowed.reason, correlation_id: corr }) };
    // F-08: agent może zgłaszać kroki tylko dla zadania, które jest do niego przypisane (fail closed).
    const owner = await this.o.tasks.agentOf(p.data.task_id);
    if (owner !== agentId) {
      return {
        ok: false,
        error: createError({ code: 'FORBIDDEN', message: 'Zadanie nie jest przypisane do tego agenta.', correlation_id: corr }),
      };
    }
    const id = `urn:uuid:${this.o.newId()}`;
    const taskUrn = `urn:uuid:${p.data.task_id}`;
    const envelope = parseEnvelope({
      id,
      instance: this.o.instance,
      spec_version: '1',
      schema_version: '1.0.0',
      type: EVT_TASK_STEP,
      source: 'core.mcp',
      actor: { kind: 'agent', id: agentId },
      intent_id: id,
      causation_depth: 0,
      correlation_id: taskUrn,
      causation_id: taskUrn,
      // Klucz z agent_id: kolizja z krokiem innego agenta nie blokuje cudzych kroków.
      idempotency_key: `task-step:${agentId}:${p.data.task_id}:${p.data.seq}`,
      ts: this.o.clock.now().toISOString(),
      taint: { sources: [`agent:${agentId}`] },
      payload: p.data,
    });
    const res = await this.o.publisher.publish(EVT_TASK_STEP, envelope);
    if (!res.ok) {
      return { ok: false, error: createError({ code: 'UNAVAILABLE', message: `Publikacja kroku nieudana: ${res.reason}`, correlation_id: corr }) };
    }
    return { ok: true };
  }
}
