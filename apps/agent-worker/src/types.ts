import type { TaintLevel } from '@acos/contracts';

export interface WorkerTask {
  id: string;
  instanceId: string;
  agentId: string;
  type: string;
  payload: Record<string, unknown>;
  taint: TaintLevel;
  availableAt: Date;
  attempts: number;
}

export interface TaskStore {
  /** Pobiera następne zadanie (queued, available_at <= now) i oznacza je jako running. */
  claimNext(now: Date): Promise<WorkerTask | null>;
  /** Przesuwa available_at zadań queued do `until`; zwraca liczbę zmienionych. */
  deferQueued(until: Date): Promise<number>;
  /** R-14: zwraca do kolejki (queued) lub konczy jako failed zadania running z wygaslym lease; zwraca liczbe. */
  reclaimExpired(now: Date, maxAttempts: number): Promise<number>;
  /** R-14: przedluza lease zadania running. */
  extendLease(id: string, now: Date): Promise<void>;
  /** R-11: oddaje zadanie do kolejki (zatrzymanie przez kill switch), nie zuzywa proby. */
  requeue(id: string): Promise<void>;
  complete(id: string, result: string): Promise<void>;
  fail(id: string, reason: string): Promise<void>;
}

export interface TaskStep {
  task_id: string;
  seq: number;
  kind: 'tool_call' | 'final' | 'error';
  label: string;
  tool?: string;
}
export interface StepReporter {
  report(step: TaskStep): Promise<void>;
}

export interface ToolResult {
  isError: boolean;
  body: Record<string, unknown>;
}
export interface ToolClient {
  callTool(name: string, args: Record<string, unknown>): Promise<ToolResult>;
}

/** R-11: zwraca powod zatrzymania (kill switch global/agent albo agent nieaktywny) lub null gdy wolno pracowac. */
export type HaltCheck = (agentId: string) => Promise<string | null>;
