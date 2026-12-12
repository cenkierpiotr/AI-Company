import { FakeClock } from '@acos/testing';
import pino from 'pino';
import type {
  StepReporter,
  TaskStep,
  TaskStore,
  ToolClient,
  ToolResult,
  WorkerTask,
} from '../src/index.js';

export const AGENT = '11111111-1111-4111-8111-111111111111';

export const task = (over: Partial<WorkerTask> = {}): WorkerTask => ({
  id: '22222222-2222-4222-8222-222222222222',
  instanceId: 'acme',
  agentId: AGENT,
  type: 'inbox.triage',
  payload: { thread: 't-1' },
  taint: 'untrusted',
  availableAt: new Date('2026-12-01T09:00:00Z'),
  attempts: 0,
  ...over,
});

export class MemoryTaskStore implements TaskStore {
  queued: WorkerTask[] = [];
  done: { id: string; result: string }[] = [];
  failed: { id: string; reason: string }[] = [];
  deferredUntil: Date[] = [];
  claims = 0;
  async claimNext(now: Date): Promise<WorkerTask | null> {
    this.claims++;
    const i = this.queued.findIndex((t) => t.availableAt <= now);
    return i < 0 ? null : this.queued.splice(i, 1)[0]!;
  }
  async deferQueued(until: Date): Promise<number> {
    this.deferredUntil.push(until);
    let n = 0;
    for (const t of this.queued) {
      if (t.availableAt < until) {
        t.availableAt = until;
        n++;
      }
    }
    return n;
  }
  reclaimed: { now: Date; max: number }[] = [];
  leases: string[] = [];
  requeued: string[] = [];
  async reclaimExpired(now: Date, max: number): Promise<number> {
    this.reclaimed.push({ now, max });
    return 0;
  }
  async extendLease(id: string): Promise<void> {
    this.leases.push(id);
  }
  async requeue(id: string): Promise<void> {
    this.requeued.push(id);
  }
  async complete(id: string, result: string): Promise<void> {
    this.done.push({ id, result });
  }
  async fail(id: string, reason: string): Promise<void> {
    this.failed.push({ id, reason });
  }
}

export class RecordingSteps implements StepReporter {
  steps: TaskStep[] = [];
  async report(step: TaskStep): Promise<void> {
    this.steps.push(step);
  }
}

export class ScriptedTools implements ToolClient {
  calls: { name: string; args: Record<string, unknown> }[] = [];
  constructor(private readonly handlers: Record<string, (args: Record<string, unknown>) => ToolResult>) {}
  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    this.calls.push({ name, args });
    const h = this.handlers[name];
    return h ? h(args) : { isError: true, body: { code: 'NOT_FOUND', message: 'brak narzędzia' } };
  }
}

export const quietLogger = (lines: string[] = []) =>
  pino({ level: 'debug' }, { write: (s: string) => void lines.push(s) });

export const NIGHT = { enabled: true, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' };
export const DAY = new Date('2026-12-01T10:00:00Z'); // 11:00 w Warszawie
export const NIGHT_TIME = new Date('2026-12-01T20:30:00Z'); // 21:30 w Warszawie
export const clockAt = (d: Date) => new FakeClock(d);
