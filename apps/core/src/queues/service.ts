import type { AuditSink, Clock } from '@acos/contracts';
import type { NightModeSettings } from '../settings/night-mode.js';
import { workingMsBetween, type FiredTimer, type TimerEngine } from '../time/timers.js';
import type { AssignmentRow, ItemRow, QueueRepo, QueueRow } from './repo.js';
import { computeDueAt, slaMinutesFor, type QueuePriority } from './sla.js';

// OIC-T06: serwis kolejek dzialowych. SLA liczone w czasie roboczym na istniejacym TimerEngine
// (cisza nocna wstrzymuje licznik). Naruszenie = jeden wpis audytowy na pozycje (idempotentnie).
// Eskalacje po lancuchu RACI to zakres OIC-T07; tu tylko wykrycie naruszenia i audyt.

export const QUEUE_TIMER_PREFIX = 'dq:';
export const QUEUE_SYSTEM_ACTOR = '00000000-0000-4000-8000-000000000a65';

export type EnqueueResult = ItemRow | 'no_queue_for_mailbox';
export type ReassignResult = AssignmentRow | 'unknown_item' | 'closed' | 'unknown_person';

export interface DeptQueueDeps {
  repo: QueueRepo;
  clock: Clock;
  timers: TimerEngine;
  night: () => NightModeSettings;
  audit: AuditSink;
}

export const timerIdForItem = (itemId: string): string => `${QUEUE_TIMER_PREFIX}${itemId}`;

export class DeptQueueService {
  constructor(private readonly d: DeptQueueDeps) {}

  async createQueue(actorId: string, input: { name: string; mailboxId: string; sla: Partial<Record<QueuePriority, number>> }): Promise<QueueRow | 'mailbox_taken'> {
    const q = await this.d.repo.createQueue(input);
    if (q === 'mailbox_taken') return q;
    await this.d.audit.append({ actor: { kind: 'human', id: actorId }, action: 'queue.created', meta: { subject_id: q.id, target_id: q.mailboxId } });
    return q;
  }

  /** Zadanie trafia do kolejki skrzynki; termin SLA z priorytetu, timer aktywny na czasie roboczym. */
  async enqueue(
    actor: { kind: 'human' | 'system' | 'agent'; id: string },
    input: { mailboxId: string; kind: string; priority: QueuePriority; taskId?: string | null },
  ): Promise<EnqueueResult> {
    const q = await this.d.repo.queueByMailbox(input.mailboxId);
    if (!q) return 'no_queue_for_mailbox';
    const createdAt = this.d.clock.now();
    const minutes = slaMinutesFor(q.sla, input.priority);
    const dueAt = computeDueAt(createdAt, minutes, this.d.night());
    const it = await this.d.repo.insertItem({ queueId: q.id, taskId: input.taskId ?? null, kind: input.kind, priority: input.priority, createdAt, dueAt });
    this.d.timers.scheduleActive(timerIdForItem(it.id), minutes * 60_000);
    await this.d.audit.append({
      actor,
      action: 'queue.item_added',
      meta: { subject_id: it.id, task_id: it.taskId ?? it.id, scope: q.id, kind: it.kind, severity: it.priority },
    });
    return it;
  }

  async assign(actorId: string, itemId: string, personId: string | null): Promise<ReassignResult> {
    const r = await this.d.repo.assign(itemId, personId, actorId, this.d.clock.now());
    if (typeof r === 'string') return r;
    const it = await this.d.repo.getItem(itemId);
    await this.d.audit.append({
      actor: { kind: 'human', id: actorId },
      action: 'queue.item_assigned',
      meta: {
        subject_id: itemId,
        task_id: it?.taskId ?? itemId,
        target_id: personId,
        from_state: r.fromPerson,
        to_state: personId,
      },
    });
    return r;
  }

  async complete(actorId: string, itemId: string, state: 'done' | 'cancelled'): Promise<boolean> {
    const ok = await this.d.repo.close(itemId, state, this.d.clock.now());
    if (!ok) return false;
    this.d.timers.cancel(timerIdForItem(itemId));
    const it = await this.d.repo.getItem(itemId);
    await this.d.audit.append({
      actor: { kind: 'human', id: actorId },
      action: 'queue.item_closed',
      meta: { subject_id: itemId, task_id: it?.taskId ?? itemId, to_state: state },
    });
    return true;
  }

  /** Odpalone timery: tylko nasze (prefiks), idempotentnie; zwraca liczbe nowych naruszen. */
  async handleFired(fired: readonly FiredTimer[]): Promise<number> {
    let n = 0;
    for (const f of fired) {
      if (!f.id.startsWith(QUEUE_TIMER_PREFIX)) continue;
      if (await this.recordBreach(f.id.slice(QUEUE_TIMER_PREFIX.length))) n++;
    }
    return n;
  }

  /** Zabezpieczenie po restarcie: wszystko po terminie w DB, czego timer nie zlapal. */
  async sweepOverdue(): Promise<number> {
    let n = 0;
    for (const it of await this.d.repo.dueItems(this.d.clock.now())) {
      this.d.timers.cancel(timerIdForItem(it.id));
      if (await this.recordBreach(it.id)) n++;
    }
    return n;
  }

  /** Po restarcie procesu: odtwarza timery otwartych pozycji z pozostalego czasu roboczego. */
  async rehydrate(): Promise<number> {
    const now = this.d.clock.now();
    let n = 0;
    for (const it of await this.d.repo.openItems()) {
      if (it.slaBreachedAt) continue;
      if (it.dueAt.getTime() <= now.getTime()) continue; // obsluzy sweepOverdue
      this.d.timers.scheduleActive(timerIdForItem(it.id), workingMsBetween(now, it.dueAt, this.d.night()));
      n++;
    }
    return n;
  }

  /** Jeden obrot: odpytanie timerow plus sweep. */
  async tick(): Promise<number> {
    return (await this.handleFired(this.d.timers.poll())) + (await this.sweepOverdue());
  }

  private async recordBreach(itemId: string): Promise<boolean> {
    const now = this.d.clock.now();
    if (!(await this.d.repo.markBreached(itemId, now))) return false;
    const it = await this.d.repo.getItem(itemId);
    await this.d.audit.append({
      actor: { kind: 'system', id: QUEUE_SYSTEM_ACTOR },
      action: 'queue.sla_breached',
      meta: { subject_id: itemId, task_id: it?.taskId ?? itemId, scope: it?.queueId ?? 'unknown', severity: it?.priority ?? 'normal', reason_code: 'sla_exceeded' },
    });
    return true;
  }
}
