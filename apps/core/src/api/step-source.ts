import { EVT_TASK_STEP, parseEnvelope, type Envelope } from '@acos/contracts';
import type { EnvelopePublisher } from '../mcp/tools.js';

/** Kroki zadania trafiające do UI: payload zdarzenia evt.task.step. */
export interface TaskStepEvent {
  taskId: string;
  payload: {
    task_id: string;
    seq: number;
    kind: 'tool_call' | 'final' | 'error';
    label: string;
    tool?: string;
  };
  ts: string;
  actorKind: string;
  actorId: string;
}

/** Abstrakcja źródła evt.task.step: SSE subskrybuje kroki, implementacje to hub w pamięci albo NATS. */
export interface StepSource {
  // Rejestracja odbiory kroków zadania; zwraca funkcję zamykającą subskrypcję.
  subscribe(taskId: string, onStep: (step: TaskStepEvent) => void): () => void;
}

/** Wyciąga TaskStepEvent z koperty (korelacja = urn:uuid:<task_id>). */
export function stepFromEnvelope(envelope: Envelope): TaskStepEvent | null {
  const p = envelope.payload as Record<string, unknown>;
  const taskId = typeof p['task_id'] === 'string' ? p['task_id'] : envelope.correlation_id.replace(/^urn:uuid:/, '');
  if (typeof p['seq'] !== 'number' || typeof p['kind'] !== 'string' || typeof p['label'] !== 'string') return null;
  return {
    taskId,
    payload: {
      task_id: taskId,
      seq: p['seq'],
      kind: p['kind'] as TaskStepEvent['payload']['kind'],
      label: p['label'],
      ...(typeof p['tool'] === 'string' ? { tool: p['tool'] } : {}),
    },
    ts: envelope.ts,
    actorKind: envelope.actor.kind,
    actorId: envelope.actor.id,
  };
}

/**
 * Hub kroków w pamięci: dla testów i e2e. Jednocześnie EnvelopePublisher (wyjście TaskStepReporter)
 * i StepSource (wejście SSE), więc krok wpada do subskrybentów synchronicznie.
 */
export class InMemoryStepHub implements StepSource, EnvelopePublisher {
  private readonly subscribers = new Map<string, Set<(step: TaskStepEvent) => void>>();

  async publish(subject: string, envelope: Envelope): Promise<{ ok: true } | { ok: false; reason: string }> {
    if (subject !== EVT_TASK_STEP) return { ok: false, reason: `Hub kroków przyjmuje tylko ${EVT_TASK_STEP}, nie ${subject}` };
    // Koperta przyszła z TaskStepReporter (już sparsowana), ale publish może dostać surowy obiekt.
    const env = envelope.id !== undefined ? envelope : (parseEnvelope(envelope) as unknown as Envelope);
    const step = stepFromEnvelope(env);
    if (!step) return { ok: false, reason: 'Koperta nie zawiera poprawnego kroku zadania' };
    const set = this.subscribers.get(step.taskId);
    if (set) for (const onStep of [...set]) onStep(step);
    return { ok: true };
  }

  /** Bezpośrednie wstrzyknięcie kroku (e2e i testy bez koperty). */
  emit(step: TaskStepEvent): void {
    const set = this.subscribers.get(step.taskId);
    if (set) for (const onStep of [...set]) onStep(step);
  }

  subscribe(taskId: string, onStep: (step: TaskStepEvent) => void): () => void {
    let set = this.subscribers.get(taskId);
    if (!set) {
      set = new Set();
      this.subscribers.set(taskId, set);
    }
    set.add(onStep);
    return () => {
      set?.delete(onStep);
      if (set && set.size === 0) this.subscribers.delete(taskId);
    };
  }
}
