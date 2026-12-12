import { EVT_TASK_STEP, parseEnvelope } from '@acos/contracts';
import type { NatsConnection, Subscription } from 'nats';
import { stepFromEnvelope, type StepSource, type TaskStepEvent } from './step-source.js';

/**
 * Źródło kroków z NATS dla produkcji: wspólna subskrypcja core na evt.task.step,
 * rozmnażana per zadanie do callbacków SSE. Filtr po task_id odbywa się w pamięci
 * (temat ma stały kształt, subskrypcja per task_id nie jest możliwa).
 */
export class NatsStepSource implements StepSource {
  private readonly perTask = new Map<string, Set<(step: TaskStepEvent) => void>>();
  private shared: Subscription | undefined;

  constructor(private readonly opts: { nc: NatsConnection }) {}

  private ensureShared(): void {
    if (this.shared) return;
    const dec = new TextDecoder();
    this.shared = this.opts.nc.subscribe(EVT_TASK_STEP, {
      callback: (_err, msg) => {
        try {
          const envelope = parseEnvelope(JSON.parse(dec.decode(msg.data)) as Record<string, unknown>);
          const step = stepFromEnvelope(envelope);
          if (!step) return;
          const set = this.perTask.get(step.taskId);
          if (set) for (const onStep of [...set]) onStep(step);
        } catch {
          // Koperta poza schematem: ignorujemy (zdarzenie niepsujące strumienia UI).
        }
      },
    });
  }

  subscribe(taskId: string, onStep: (step: TaskStepEvent) => void): () => void {
    this.ensureShared();
    let set = this.perTask.get(taskId);
    if (!set) {
      set = new Set();
      this.perTask.set(taskId, set);
    }
    set.add(onStep);
    return () => {
      set?.delete(onStep);
      if (set && set.size === 0) this.perTask.delete(taskId);
    };
  }

  async close(): Promise<void> {
    this.shared?.unsubscribe();
    this.perTask.clear();
    await this.opts.nc.flush();
  }
}
