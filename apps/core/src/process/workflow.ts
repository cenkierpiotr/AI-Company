import { normalizeSteps, type Clock, type NormalizedStep, type ProcessStep, type StepCompensation, type StepCondition } from '@acos/contracts';
import { createHash } from 'node:crypto';
import type { AuditPool } from '../audit/pool.js';
import { withSpan } from '../telemetry/tracing.js';

// W7: silnik DAG z sagami. Kroki z zaleznosciami (needs) uruchamiane rownolegle, gdy zaleznosci zakonczone;
// porazka kroku (po retry) uruchamia kompensacje wykonanych krokow w odwrotnej kolejnosci (idempotentnie, z audytem).

export type StepStatus = 'pending' | 'running' | 'waiting' | 'done' | 'failed' | 'skipped' | 'compensated' | 'compensation_failed';
export type InstanceStatus = 'running' | 'waiting' | 'compensating' | 'done' | 'failed';

export interface StepRun {
  instanceId: string;
  stepId: string;
  status: StepStatus;
  attempts: number;
  output: Record<string, unknown> | null;
  errorCode: string | null;
  deadlineAt: Date | null;
  nextAttemptAt: Date | null;
  doneSeq: number | null;
}

export interface WorkflowEvent {
  instanceId: string;
  stepId: string | null;
  event: string;
  detail: Record<string, unknown>;
  at: Date;
}

export interface WorkflowInstance {
  instanceId: string;
  definitionId: string;
  correlationId: string;
  context: Record<string, unknown>;
  status: InstanceStatus;
}

export interface StepPatch {
  status?: StepStatus;
  output?: Record<string, unknown> | null;
  errorCode?: string | null;
  deadlineAt?: Date | null;
  nextAttemptAt?: Date | null;
}

export interface WorkflowStore {
  /** Atomowo tworzy instancje i wiersze krokow; false = instancja juz istnieje (duplikat zdarzenia). */
  initInstance(i: { instanceId: string; definitionId: string; correlationId: string; context: Record<string, unknown>; stepIds: string[]; at: Date }): Promise<boolean>;
  loadInstance(instanceId: string): Promise<WorkflowInstance | undefined>;
  loadRuns(instanceId: string): Promise<StepRun[]>;
  /** pending -> running, attempts+1 (atomowo; false = ktos inny juz zajal krok). */
  claim(instanceId: string, stepId: string, at: Date): Promise<boolean>;
  /** Zmiana warunkowa: tylko gdy aktualny status nalezy do `expect`. status=done nadaje done_seq. */
  patch(instanceId: string, stepId: string, p: StepPatch, expect: StepStatus[], at: Date): Promise<boolean>;
  setInstanceStatus(instanceId: string, status: InstanceStatus): Promise<void>;
  appendEvent(e: WorkflowEvent): Promise<void>;
  /** Instancje do ruszenia: retry gotowe, terminy minione, kompensacje do dokonczenia. */
  due(at: Date): Promise<Array<{ instanceId: string; stepId: string | null; reason: 'retry' | 'timeout' | 'compensate' }>>;
  waiting(): Promise<Array<{ instanceId: string; stepId: string }>>;
}

export class InMemoryWorkflowStore implements WorkflowStore {
  readonly events: WorkflowEvent[] = [];
  private readonly instances = new Map<string, WorkflowInstance>();
  private readonly runs = new Map<string, Map<string, StepRun>>();

  async initInstance(i: { instanceId: string; definitionId: string; correlationId: string; context: Record<string, unknown>; stepIds: string[] }): Promise<boolean> {
    if (this.instances.has(i.instanceId)) return false;
    this.instances.set(i.instanceId, { instanceId: i.instanceId, definitionId: i.definitionId, correlationId: i.correlationId, context: i.context, status: 'running' });
    const m = new Map<string, StepRun>();
    for (const s of i.stepIds) {
      m.set(s, { instanceId: i.instanceId, stepId: s, status: 'pending', attempts: 0, output: null, errorCode: null, deadlineAt: null, nextAttemptAt: null, doneSeq: null });
    }
    this.runs.set(i.instanceId, m);
    return true;
  }
  async loadInstance(id: string): Promise<WorkflowInstance | undefined> {
    const i = this.instances.get(id);
    return i ? { ...i } : undefined;
  }
  async loadRuns(id: string): Promise<StepRun[]> {
    return [...(this.runs.get(id)?.values() ?? [])].map((r) => ({ ...r }));
  }
  async claim(id: string, stepId: string): Promise<boolean> {
    const r = this.runs.get(id)?.get(stepId);
    if (!r || r.status !== 'pending') return false;
    r.status = 'running';
    r.attempts += 1;
    r.nextAttemptAt = null;
    return true;
  }
  async patch(id: string, stepId: string, p: StepPatch, expect: StepStatus[]): Promise<boolean> {
    const m = this.runs.get(id);
    const r = m?.get(stepId);
    if (!m || !r || !expect.includes(r.status)) return false;
    if (p.status === 'done') r.doneSeq = Math.max(0, ...[...m.values()].map((x) => x.doneSeq ?? 0)) + 1;
    if (p.status !== undefined) r.status = p.status;
    if (p.output !== undefined) r.output = p.output;
    if (p.errorCode !== undefined) r.errorCode = p.errorCode;
    if (p.deadlineAt !== undefined) r.deadlineAt = p.deadlineAt;
    if (p.nextAttemptAt !== undefined) r.nextAttemptAt = p.nextAttemptAt;
    return true;
  }
  async setInstanceStatus(id: string, status: InstanceStatus): Promise<void> {
    const i = this.instances.get(id);
    if (i) i.status = status;
  }
  async appendEvent(e: WorkflowEvent): Promise<void> {
    this.events.push(e);
  }
  async due(at: Date): Promise<Array<{ instanceId: string; stepId: string | null; reason: 'retry' | 'timeout' | 'compensate' }>> {
    const out: Array<{ instanceId: string; stepId: string | null; reason: 'retry' | 'timeout' | 'compensate' }> = [];
    for (const [id, m] of this.runs) {
      if (this.instances.get(id)?.status === 'compensating') out.push({ instanceId: id, stepId: null, reason: 'compensate' });
      for (const r of m.values()) {
        if (r.status === 'pending' && r.nextAttemptAt && r.nextAttemptAt <= at) out.push({ instanceId: id, stepId: r.stepId, reason: 'retry' });
        if ((r.status === 'waiting' || r.status === 'running') && r.deadlineAt && r.deadlineAt <= at) out.push({ instanceId: id, stepId: r.stepId, reason: 'timeout' });
      }
    }
    return out;
  }
  async waiting(): Promise<Array<{ instanceId: string; stepId: string }>> {
    const out: Array<{ instanceId: string; stepId: string }> = [];
    for (const [id, m] of this.runs) for (const r of m.values()) if (r.status === 'waiting') out.push({ instanceId: id, stepId: r.stepId });
    return out;
  }
}

type RunRow = {
  instance_id: string;
  step_id: string;
  status: StepStatus;
  attempts: number;
  output: Record<string, unknown> | null;
  error_code: string | null;
  deadline_at: string | Date | null;
  next_attempt_at: string | Date | null;
  done_seq: number | null;
};
const toDate = (v: string | Date | null): Date | null => (v === null ? null : v instanceof Date ? v : new Date(v));

export class PgWorkflowStore implements WorkflowStore {
  constructor(private readonly pool: AuditPool) {}

  async initInstance(i: { instanceId: string; definitionId: string; correlationId: string; context: Record<string, unknown>; stepIds: string[]; at: Date }): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const ins = await client.query(
        `INSERT INTO process_instances (id, definition_id, status, context, correlation_id) VALUES ($1, $2, 'running', $3::jsonb, $4) ON CONFLICT (id) DO NOTHING RETURNING id`,
        [i.instanceId, i.definitionId, JSON.stringify(i.context), i.correlationId],
      );
      if (ins.rows.length === 0) {
        await client.query('ROLLBACK');
        return false;
      }
      for (const s of i.stepIds) {
        await client.query(`INSERT INTO process_step_runs (instance_id, step_id, status, updated_at) VALUES ($1, $2, 'pending', $3::timestamptz)`, [i.instanceId, s, i.at.toISOString()]);
      }
      await client.query('COMMIT');
      return true;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async loadInstance(id: string): Promise<WorkflowInstance | undefined> {
    const { rows } = await this.pool.query('SELECT id, definition_id, correlation_id, context, status FROM process_instances WHERE id = $1', [id]);
    const r = rows[0] as { id: string; definition_id: string; correlation_id: string; context: Record<string, unknown>; status: string } | undefined;
    return r && { instanceId: r.id, definitionId: r.definition_id, correlationId: r.correlation_id, context: r.context, status: r.status as InstanceStatus };
  }

  async loadRuns(id: string): Promise<StepRun[]> {
    const { rows } = await this.pool.query(
      'SELECT instance_id, step_id, status, attempts, output, error_code, deadline_at, next_attempt_at, done_seq FROM process_step_runs WHERE instance_id = $1',
      [id],
    );
    return (rows as RunRow[]).map((r) => ({
      instanceId: r.instance_id,
      stepId: r.step_id,
      status: r.status,
      attempts: r.attempts,
      output: r.output,
      errorCode: r.error_code,
      deadlineAt: toDate(r.deadline_at),
      nextAttemptAt: toDate(r.next_attempt_at),
      doneSeq: r.done_seq,
    }));
  }

  async claim(id: string, stepId: string, at: Date): Promise<boolean> {
    const { rows } = await this.pool.query(
      `UPDATE process_step_runs SET status = 'running', attempts = attempts + 1, next_attempt_at = NULL, updated_at = $3::timestamptz
       WHERE instance_id = $1 AND step_id = $2 AND status = 'pending' RETURNING step_id`,
      [id, stepId, at.toISOString()],
    );
    return rows.length > 0;
  }

  async patch(id: string, stepId: string, p: StepPatch, expect: StepStatus[], at: Date): Promise<boolean> {
    const sets: string[] = ['updated_at = $4::timestamptz'];
    const params: unknown[] = [id, stepId, expect, at.toISOString()];
    const add = (col: string, val: unknown, cast = ''): void => {
      params.push(val);
      sets.push(`${col} = $${params.length}${cast}`);
    };
    if (p.status !== undefined) add('status', p.status);
    if (p.status === 'done') sets.push('done_seq = (SELECT COALESCE(MAX(done_seq), 0) + 1 FROM process_step_runs WHERE instance_id = $1)');
    if (p.output !== undefined) add('output', p.output === null ? null : JSON.stringify(p.output), '::jsonb');
    if (p.errorCode !== undefined) add('error_code', p.errorCode);
    if (p.deadlineAt !== undefined) add('deadline_at', p.deadlineAt?.toISOString() ?? null, '::timestamptz');
    if (p.nextAttemptAt !== undefined) add('next_attempt_at', p.nextAttemptAt?.toISOString() ?? null, '::timestamptz');
    const { rows } = await this.pool.query(
      `UPDATE process_step_runs SET ${sets.join(', ')} WHERE instance_id = $1 AND step_id = $2 AND status = ANY($3::text[]) RETURNING step_id`,
      params,
    );
    return rows.length > 0;
  }

  async setInstanceStatus(id: string, status: InstanceStatus): Promise<void> {
    await this.pool.query('UPDATE process_instances SET status = $2 WHERE id = $1', [id, status]);
  }

  async appendEvent(e: WorkflowEvent): Promise<void> {
    await this.pool.query('INSERT INTO process_step_events (instance_id, step_id, event, detail, at) VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz)', [
      e.instanceId,
      e.stepId,
      e.event,
      JSON.stringify(e.detail),
      e.at.toISOString(),
    ]);
  }

  async due(at: Date): Promise<Array<{ instanceId: string; stepId: string | null; reason: 'retry' | 'timeout' | 'compensate' }>> {
    const iso = at.toISOString();
    const runs = await this.pool.query(
      `SELECT instance_id, step_id, CASE WHEN status = 'pending' THEN 'retry' ELSE 'timeout' END AS reason FROM process_step_runs
       WHERE (status = 'pending' AND next_attempt_at <= $1::timestamptz) OR (status IN ('waiting', 'running') AND deadline_at <= $1::timestamptz)`,
      [iso],
    );
    const comp = await this.pool.query(`SELECT id FROM process_instances WHERE status = 'compensating'`);
    return [
      ...(runs.rows as Array<{ instance_id: string; step_id: string; reason: 'retry' | 'timeout' }>).map((r) => ({ instanceId: r.instance_id, stepId: r.step_id, reason: r.reason })),
      ...(comp.rows as Array<{ id: string }>).map((r) => ({ instanceId: r.id, stepId: null, reason: 'compensate' as const })),
    ];
  }

  async waiting(): Promise<Array<{ instanceId: string; stepId: string }>> {
    const { rows } = await this.pool.query(`SELECT instance_id, step_id FROM process_step_runs WHERE status = 'waiting'`);
    return (rows as Array<{ instance_id: string; step_id: string }>).map((r) => ({ instanceId: r.instance_id, stepId: r.step_id }));
  }
}

export interface StepCall {
  instanceId: string;
  stepId: string;
  correlationId: string;
  attempt: number;
  /** Stabilny klucz idempotencji: ponowienie tego samego wywolania nie moze zdublowac skutku. */
  idempotencyKey: string;
}

export interface StepExecutors {
  /** Kolejkuje zadanie; zakonczenie zglasza `runtime.complete` / `runtime.fail`. */
  assignTask(c: StepCall & { agentId: string; taskType: string }): Promise<void>;
  /** Zleca decyzje czlowieka; wynik zglasza `runtime.complete` / `runtime.fail` (odrzucenie = fail). */
  requestApproval(c: StepCall & { zone: string | undefined; intentType: string | undefined }): Promise<void>;
  /** Synchroniczne wywolanie domeny w trybie szkicu; zwraca wynik (bez PII). */
  callDomain(c: StepCall & { domain: string; action: string; context: Record<string, unknown> }): Promise<Record<string, unknown>>;
  compensate(c: StepCall & { compensation: StepCompensation; output: Record<string, unknown> | null }): Promise<void>;
}

export interface WorkflowDeps {
  store: WorkflowStore;
  clock: Clock;
  executors: StepExecutors;
  /** Dsl definicji (kroki) po id definicji. */
  steps: (definitionId: string) => Promise<readonly ProcessStep[] | undefined>;
}

/** Deterministyczny UUID z (zdarzenie, definicja): powtorka zdarzenia daje ten sam id instancji = idempotentny start. */
export function deterministicInstanceId(eventId: string, definitionId: string): string {
  const h = createHash('sha256').update(`${eventId}:${definitionId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Definicja wymaga silnika DAG, gdy uzywa cokolwiek poza prostym lancuchem assign_task. */
export function isGraphDefinition(steps: readonly ProcessStep[]): boolean {
  return steps.some((s) => s.kind !== 'assign_task' || s.needs !== undefined || s.retry !== undefined || s.timeout_s !== undefined || s.compensate !== undefined);
}

function pathGet(root: unknown, path: string[]): unknown {
  let cur: unknown = root;
  for (const k of path) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

export function evaluateCondition(c: StepCondition, context: Record<string, unknown>, outputs: Record<string, Record<string, unknown> | null>): boolean {
  const [head, ...rest] = c.field.split('.') as [string, ...string[]];
  const actual = head === 'context' ? pathGet(context, rest) : pathGet(outputs[head] ?? undefined, rest);
  switch (c.op) {
    case 'exists':
      return actual !== undefined && actual !== null;
    case 'eq':
      return actual === c.value;
    case 'neq':
      return actual !== c.value;
    case 'gt':
      return typeof actual === 'number' && typeof c.value === 'number' && actual > c.value;
    case 'lt':
      return typeof actual === 'number' && typeof c.value === 'number' && actual < c.value;
  }
}

const TERMINAL_OK: StepStatus[] = ['done', 'skipped'];

export class WorkflowRuntime {
  constructor(private readonly deps: WorkflowDeps) {}

  async start(i: { instanceId: string; definitionId: string; correlationId: string; context?: Record<string, unknown> }, steps: readonly ProcessStep[]): Promise<'created' | 'duplicate'> {
    const norm = normalizeSteps(steps);
    const at = this.deps.clock.now();
    const created = await this.deps.store.initInstance({ ...i, context: i.context ?? {}, stepIds: norm.map((s) => s.id), at });
    if (!created) return 'duplicate';
    await this.emit(i.instanceId, null, 'instance_started', { steps: norm.length });
    await this.advance(i.instanceId);
    return 'created';
  }

  /** Zakonczenie kroku oczekujacego (zadanie, decyzja, zdarzenie). Idempotentne: powtorka nic nie zmienia. */
  async complete(instanceId: string, stepId: string, output: Record<string, unknown> = {}): Promise<void> {
    const ok = await this.deps.store.patch(instanceId, stepId, { status: 'done', output, errorCode: null, deadlineAt: null }, ['waiting', 'running'], this.deps.clock.now());
    if (ok) await this.emit(instanceId, stepId, 'step_done', {});
    await this.advance(instanceId);
  }

  /** Porazka kroku (blad zadania, odrzucona decyzja, timeout): retry albo saga. */
  async fail(instanceId: string, stepId: string, errorCode = 'step_failed'): Promise<void> {
    await this.handleFailure(instanceId, stepId, errorCode);
    await this.advance(instanceId);
  }

  /** Zdarzenie dla krokow wait_event (dopasowanie `evt.x.*` lub rownosc typu). Wynik kroku: tylko typ zdarzenia. */
  async deliverEvent(eventType: string, correlationId?: string): Promise<number> {
    let n = 0;
    for (const w of await this.deps.store.waiting()) {
      const inst = await this.deps.store.loadInstance(w.instanceId);
      if (!inst || (correlationId && inst.correlationId !== correlationId)) continue;
      const step = normalizeSteps((await this.deps.steps(inst.definitionId)) ?? []).find((s) => s.id === w.stepId);
      if (step?.kind !== 'wait_event') continue;
      const pat = step.event_type;
      if (pat.endsWith('.*') ? eventType.startsWith(pat.slice(0, -1)) : pat === eventType) {
        await this.complete(w.instanceId, w.stepId, { event_type: eventType });
        n++;
      }
    }
    return n;
  }

  /** Cykliczne: retry po backoffie, timeouty, dokonczenie kompensacji po awarii procesu. */
  async tick(): Promise<void> {
    const now = this.deps.clock.now();
    for (const d of await this.deps.store.due(now)) {
      if (d.reason === 'timeout' && d.stepId) await this.handleFailure(d.instanceId, d.stepId, 'timeout');
      if (d.reason === 'compensate') await this.compensate(d.instanceId);
      await this.advance(d.instanceId);
    }
  }

  async advance(instanceId: string): Promise<void> {
    const inst = await this.deps.store.loadInstance(instanceId);
    if (!inst) return;
    await withSpan('process.advance', { correlationId: inst.correlationId, attributes: { 'acos.instance_id': instanceId } }, async () => {
      for (let guard = 0; guard < 1000; guard++) {
        const cur = await this.deps.store.loadInstance(instanceId);
        if (!cur || cur.status === 'done' || cur.status === 'failed') return;
        if (cur.status === 'compensating') {
          await this.compensate(instanceId);
          return;
        }
        const raw = await this.deps.steps(cur.definitionId);
        if (!raw) return;
        const steps = normalizeSteps(raw);
        const runs = new Map((await this.deps.store.loadRuns(instanceId)).map((r) => [r.stepId, r]));
        const ready: NormalizedStep[] = [];
        let progressed = false;
        const now = this.deps.clock.now();
        for (const s of steps) {
          const r = runs.get(s.id);
          if (r?.status !== 'pending') continue;
          // Odrzucona galaz: krok wskazany przez branch, ktory go nie wybral, jest pomijany niezaleznie od innych zaleznosci.
          const excluded = s.needs.some((n) => this.excludedByBranch(steps, runs, s, n));
          const eff = excluded ? s.needs.map(() => 'skipped' as StepStatus) : s.needs.map((n) => runs.get(n)?.status);
          if (!eff.every((st) => st !== undefined && TERMINAL_OK.includes(st))) continue;
          if (eff.length > 0 && eff.every((st) => st === 'skipped')) {
            if (await this.deps.store.patch(instanceId, s.id, { status: 'skipped' }, ['pending'], now)) {
              await this.emit(instanceId, s.id, 'step_skipped', {});
              progressed = true;
            }
            continue;
          }
          if (r.nextAttemptAt && r.nextAttemptAt > now) continue;
          ready.push(s);
        }
        // Niezalezne galezie ida rownolegle; atomowy claim chroni przed podwojnym uruchomieniem.
        const results = await Promise.all(ready.map((s) => this.execute(cur, s)));
        if (results.some(Boolean)) progressed = true;
        if (!progressed) break;
      }
      await this.settle(instanceId);
    });
  }

  private excludedByBranch(steps: NormalizedStep[], runs: Map<string, StepRun>, step: NormalizedStep, needId: string): boolean {
    const run = runs.get(needId);
    const need = steps.find((x) => x.id === needId);
    if (run?.status !== 'done' || need?.kind !== 'branch') return false;
    const targets = [...need.on_true, ...need.on_false];
    const selected = (run.output?.['selected'] as string[] | undefined) ?? [];
    return targets.includes(step.id) && !selected.includes(step.id);
  }

  /** true = krok sie ruszyl (zmienil stan). */
  private async execute(inst: WorkflowInstance, s: NormalizedStep): Promise<boolean> {
    const store = this.deps.store;
    const now = this.deps.clock.now();
    if (!(await store.claim(inst.instanceId, s.id, now))) return false;
    const run = (await store.loadRuns(inst.instanceId)).find((r) => r.stepId === s.id);
    const attempt = run?.attempts ?? 1;
    const deadline = s.timeout_s ? new Date(now.getTime() + s.timeout_s * 1000) : null;
    if (deadline) await store.patch(inst.instanceId, s.id, { deadlineAt: deadline }, ['running'], now);
    await this.emit(inst.instanceId, s.id, 'step_started', { kind: s.kind, attempt });
    const call: StepCall = {
      instanceId: inst.instanceId,
      stepId: s.id,
      correlationId: inst.correlationId,
      attempt,
      idempotencyKey: `${inst.instanceId}:${s.id}:${attempt}`,
    };
    try {
      await withSpan(
        'process.step',
        { correlationId: inst.correlationId, attributes: { 'acos.step.id': s.id, 'acos.step.kind': s.kind, 'acos.step.attempt': attempt, 'acos.instance_id': inst.instanceId } },
        async () => {
          switch (s.kind) {
            case 'branch': {
              const outputs: Record<string, Record<string, unknown> | null> = {};
              for (const r of await store.loadRuns(inst.instanceId)) outputs[r.stepId] = r.output;
              const result = evaluateCondition(s.condition, inst.context, outputs);
              const selected = result ? s.on_true : s.on_false;
              await store.patch(inst.instanceId, s.id, { status: 'done', output: { result, selected }, deadlineAt: null }, ['running'], this.deps.clock.now());
              await this.emit(inst.instanceId, s.id, 'branch_selected', { result, selected });
              return;
            }
            case 'call_domain': {
              const out = await this.deps.executors.callDomain({ ...call, domain: s.domain, action: s.action, context: inst.context });
              await store.patch(inst.instanceId, s.id, { status: 'done', output: out, deadlineAt: null }, ['running'], this.deps.clock.now());
              await this.emit(inst.instanceId, s.id, 'step_done', {});
              return;
            }
            case 'assign_task': {
              await this.deps.executors.assignTask({ ...call, agentId: (s.agent ?? s.agent_id ?? '') as string, taskType: s.task_type });
              await store.patch(inst.instanceId, s.id, { status: 'waiting' }, ['running'], this.deps.clock.now());
              return;
            }
            case 'approval': {
              await this.deps.executors.requestApproval({ ...call, zone: s.zone, intentType: s.intent_type });
              await store.patch(inst.instanceId, s.id, { status: 'waiting' }, ['running'], this.deps.clock.now());
              return;
            }
            case 'wait_event': {
              await store.patch(inst.instanceId, s.id, { status: 'waiting' }, ['running'], this.deps.clock.now());
              return;
            }
          }
        },
      );
    } catch {
      await this.handleFailure(inst.instanceId, s.id, 'executor_error');
    }
    return true;
  }

  private async handleFailure(instanceId: string, stepId: string, errorCode: string): Promise<void> {
    const store = this.deps.store;
    const inst = await store.loadInstance(instanceId);
    if (!inst || inst.status === 'done' || inst.status === 'failed' || inst.status === 'compensating') return;
    const steps = normalizeSteps((await this.deps.steps(inst.definitionId)) ?? []);
    const step = steps.find((x) => x.id === stepId);
    const run = (await store.loadRuns(instanceId)).find((r) => r.stepId === stepId);
    if (!step || !run || !['running', 'waiting'].includes(run.status)) return;
    const now = this.deps.clock.now();
    if (step.retry && run.attempts < step.retry.max_attempts) {
      const next = new Date(now.getTime() + step.retry.backoff_s * 1000);
      if (await store.patch(instanceId, stepId, { status: 'pending', errorCode, nextAttemptAt: next, deadlineAt: null }, ['running', 'waiting'], now)) {
        await this.emit(instanceId, stepId, 'retry_scheduled', { attempt: run.attempts, error_code: errorCode });
      }
      return;
    }
    if (!(await store.patch(instanceId, stepId, { status: 'failed', errorCode, deadlineAt: null }, ['running', 'waiting'], now))) return;
    await this.emit(instanceId, stepId, 'step_failed', { error_code: errorCode, attempts: run.attempts });
    await store.setInstanceStatus(instanceId, 'compensating');
    await this.compensate(instanceId);
  }

  /** Saga: anuluje kroki w toku, potem kompensuje wykonane w odwrotnej kolejnosci. Powtarzalne (idempotentne). */
  private async compensate(instanceId: string): Promise<void> {
    const store = this.deps.store;
    const inst = await store.loadInstance(instanceId);
    if (!inst || inst.status === 'failed' || inst.status === 'done') return;
    await withSpan('process.compensate', { correlationId: inst.correlationId, attributes: { 'acos.instance_id': instanceId } }, async () => {
      const steps = normalizeSteps((await this.deps.steps(inst.definitionId)) ?? []);
      const runs = await store.loadRuns(instanceId);
      const now = this.deps.clock.now();
      for (const r of runs) {
        if (['pending', 'running', 'waiting'].includes(r.status)) {
          if (await store.patch(instanceId, r.stepId, { status: 'skipped', errorCode: 'cancelled', deadlineAt: null, nextAttemptAt: null }, ['pending', 'running', 'waiting'], now)) {
            await this.emit(instanceId, r.stepId, 'step_cancelled', {});
          }
        }
      }
      const todo = runs
        .filter((r) => (r.status === 'done' || r.status === 'compensation_failed') && steps.find((s) => s.id === r.stepId)?.compensate)
        .sort((a, b) => (b.doneSeq ?? 0) - (a.doneSeq ?? 0));
      let incomplete = false;
      for (const r of todo) {
        const compensation = steps.find((s) => s.id === r.stepId)?.compensate as StepCompensation;
        try {
          await this.deps.executors.compensate({
            instanceId,
            stepId: r.stepId,
            correlationId: inst.correlationId,
            attempt: r.attempts,
            idempotencyKey: `${instanceId}:${r.stepId}:compensate`,
            compensation,
            output: r.output,
          });
          await store.patch(instanceId, r.stepId, { status: 'compensated', errorCode: null }, ['done', 'compensation_failed'], this.deps.clock.now());
          await this.emit(instanceId, r.stepId, 'step_compensated', {});
        } catch {
          incomplete = true;
          await store.patch(instanceId, r.stepId, { status: 'compensation_failed', errorCode: 'compensation_error' }, ['done', 'compensation_failed'], this.deps.clock.now());
          await this.emit(instanceId, r.stepId, 'compensation_failed', {});
        }
      }
      await store.setInstanceStatus(instanceId, 'failed');
      await this.emit(instanceId, null, incomplete ? 'instance_failed_compensation_incomplete' : 'instance_failed', {});
    });
  }

  private async settle(instanceId: string): Promise<void> {
    const store = this.deps.store;
    const inst = await store.loadInstance(instanceId);
    if (!inst || inst.status === 'failed' || inst.status === 'done' || inst.status === 'compensating') return;
    const runs = await store.loadRuns(instanceId);
    if (runs.every((r) => r.status === 'done' || r.status === 'skipped')) {
      await store.setInstanceStatus(instanceId, 'done');
      await this.emit(instanceId, null, 'instance_done', {});
    } else {
      const next = runs.some((r) => r.status === 'running' || r.status === 'pending') ? 'running' : 'waiting';
      if (inst.status !== next) await store.setInstanceStatus(instanceId, next);
    }
  }

  private async emit(instanceId: string, stepId: string | null, event: string, detail: Record<string, unknown>): Promise<void> {
    await this.deps.store.appendEvent({ instanceId, stepId, event, detail, at: this.deps.clock.now() });
  }
}
