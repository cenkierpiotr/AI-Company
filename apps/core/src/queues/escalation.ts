import type { AuditSink, Clock } from '@acos/contracts';
import type { NightModeSettings } from '../settings/night-mode.js';
import { addWorkingTime } from '../time/timers.js';
import type { Delegation } from '../org/delegation.js';
import type { Queryable } from '../safety/counter-store.js';
import type { ItemRow, QueueRepo } from './repo.js';

// OIC-T07: eskalacje SLA po lancuchu RACI z uwzglednieniem delegacji i pomijaniem nieaktywnych.
// Stan trzymany wylacznie w bazie (sla_breached_at + queue_escalations), wiec restart procesu nic nie gubi,
// a klucz (item_id, level) gwarantuje dokladnie jedna eskalacje na poziom.

export const ESCALATION_SYSTEM_ACTOR = '00000000-0000-4000-8000-000000000a67';
export type RaciCode = 'R' | 'A' | 'C' | 'I';
export const RACI_CODES: readonly RaciCode[] = ['R', 'A', 'C', 'I'];

export interface ChainEntry {
  queueId: string;
  level: number;
  personId: string;
  raci: RaciCode;
  /** Minuty (czasu roboczego) od naruszenia SLA do eskalacji na ten poziom. */
  afterMinutes: number;
}

export interface EscalationRow {
  itemId: string;
  level: number;
  personId: string;
  raci: RaciCode;
  delegationId: string | null;
  fromPersonId: string | null;
  delegatedBy: string | null;
  escalatedAt: Date;
  notifiedAt: Date | null;
}

export interface EscalationRepo {
  setChain(queueId: string, entries: ChainEntry[]): Promise<void>;
  chain(queueId: string): Promise<ChainEntry[]>;
  /** Otwarte pozycje z naruszonym SLA. */
  breachedOpenItems(): Promise<ItemRow[]>;
  existingLevels(itemId: string): Promise<number[]>;
  /** Atomowo i idempotentnie; true tylko dla pierwszego wstawienia danego (item, level). */
  tryInsert(row: EscalationRow): Promise<boolean>;
  pendingNotifications(): Promise<EscalationRow[]>;
  markNotified(itemId: string, level: number, at: Date): Promise<boolean>;
  list(itemId: string): Promise<EscalationRow[]>;
}

export interface EscalationDirectory {
  isActive(personId: string): Promise<boolean>;
}

/** Zrodlo aktywnych delegacji: delegacje aktywne teraz, w ktorych delegujacym jest osoba. */
export interface DelegationSource {
  activeFrom(personId: string, now: Date): Promise<Delegation[]>;
}

export interface EscalationNotifier {
  notify(n: { itemId: string; queueId: string; personId: string; level: number; raci: RaciCode }): Promise<void>;
}

export interface EscalationDeps {
  repo: EscalationRepo;
  queues: QueueRepo;
  directory: EscalationDirectory;
  delegations: DelegationSource;
  notifier: EscalationNotifier;
  clock: Clock;
  night: () => NightModeSettings;
  audit: AuditSink;
}

export class EscalationService {
  constructor(private readonly d: EscalationDeps) {}

  /** Ustawia lancuch eskalacji kolejki (poziomy 1..10, bez powtorzen). */
  async setChain(actorId: string, queueId: string, entries: Omit<ChainEntry, 'queueId'>[]): Promise<'ok' | 'unknown_queue' | 'invalid'> {
    if (!(await this.d.queues.getQueue(queueId))) return 'unknown_queue';
    const levels = new Set(entries.map((e) => e.level));
    const valid =
      levels.size === entries.length &&
      entries.every((e) => Number.isInteger(e.level) && e.level >= 1 && e.level <= 10 && RACI_CODES.includes(e.raci) && e.afterMinutes >= 0);
    if (!valid) return 'invalid';
    await this.d.repo.setChain(
      queueId,
      entries.map((e) => ({ ...e, queueId })),
    );
    await this.d.audit.append({
      actor: { kind: 'human', id: actorId },
      action: 'queue.escalation_chain_set',
      meta: { subject_id: queueId, scope: queueId, count: entries.length },
    });
    return 'ok';
  }

  /** Kogo faktycznie powiadomic za osobe z lancucha: aktywny zastepca z delegacji albo ona sama. */
  private async resolveTarget(personId: string, now: Date): Promise<{ personId: string; delegation: Delegation | null } | null> {
    const ds = (await this.d.delegations.activeFrom(personId, now)).slice().sort((a, b) => a.id.localeCompare(b.id));
    for (const del of ds) {
      if (await this.d.directory.isActive(del.toPersonId)) return { personId: del.toPersonId, delegation: del };
    }
    return (await this.d.directory.isActive(personId)) ? { personId, delegation: null } : null;
  }

  /** Jeden obrot: wylicza nalezne eskalacje i wysyla zalegle powiadomienia. Zwraca liczbe nowych eskalacji. */
  async tick(): Promise<number> {
    const now = this.d.clock.now();
    let created = 0;
    for (const it of await this.d.repo.breachedOpenItems()) {
      if (!it.slaBreachedAt) continue;
      const done = new Set(await this.d.repo.existingLevels(it.id));
      for (const e of (await this.d.repo.chain(it.queueId)).sort((a, b) => a.level - b.level)) {
        if (done.has(e.level)) continue;
        const dueAt = addWorkingTime(it.slaBreachedAt, e.afterMinutes * 60_000, this.d.night());
        if (dueAt.getTime() > now.getTime()) continue; // ten poziom jeszcze nie jest wymagalny
        const target = await this.resolveTarget(e.personId, now);
        if (!target) continue; // nieaktywny bez zastepcy: pomijamy poziom, eskalacja idzie dalej
        const row: EscalationRow = {
          itemId: it.id,
          level: e.level,
          personId: target.personId,
          raci: e.raci,
          delegationId: target.delegation?.id ?? null,
          fromPersonId: target.delegation ? e.personId : null,
          delegatedBy: target.delegation?.createdBy ?? null,
          escalatedAt: now,
          notifiedAt: null,
        };
        if (!(await this.d.repo.tryInsert(row))) continue;
        created++;
        await this.d.audit.append({
          actor: { kind: 'system', id: ESCALATION_SYSTEM_ACTOR },
          action: 'queue.escalated',
          meta: {
            subject_id: it.id,
            task_id: it.taskId ?? it.id,
            scope: it.queueId,
            target_id: row.personId,
            level: e.level,
            raci: e.raci,
            reason_code: 'sla_exceeded',
            ...(target.delegation
              ? { delegation_id: target.delegation.id, delegated_by: target.delegation.createdBy, delegated_from: e.personId }
              : {}),
          },
        });
      }
    }
    await this.flushNotifications();
    return created;
  }

  /** Powiadomienia z zapisanych eskalacji; notified_at ustawiane po wyslaniu (restart nie gubi zdarzen). */
  async flushNotifications(): Promise<number> {
    let n = 0;
    for (const r of await this.d.repo.pendingNotifications()) {
      const item = await this.d.queues.getItem(r.itemId);
      if (!item) continue;
      if (item.state !== 'open') {
        await this.d.repo.markNotified(r.itemId, r.level, this.d.clock.now()); // zamkniete w miedzyczasie: nie budzimy
        continue;
      }
      await this.d.notifier.notify({ itemId: r.itemId, queueId: item.queueId, personId: r.personId, level: r.level, raci: r.raci });
      if (await this.d.repo.markNotified(r.itemId, r.level, this.d.clock.now())) n++;
    }
    return n;
  }
}

const cloneRow = (r: EscalationRow): EscalationRow => ({ ...r });

export class InMemoryEscalationRepo implements EscalationRepo {
  private readonly chains = new Map<string, ChainEntry[]>();
  private readonly rows: EscalationRow[] = [];
  constructor(private readonly queues: QueueRepo) {}

  async setChain(queueId: string, entries: ChainEntry[]): Promise<void> {
    this.chains.set(
      queueId,
      entries.map((e) => ({ ...e })),
    );
  }
  async chain(queueId: string): Promise<ChainEntry[]> {
    return (this.chains.get(queueId) ?? []).map((e) => ({ ...e }));
  }
  async breachedOpenItems(): Promise<ItemRow[]> {
    return (await this.queues.openItems()).filter((i) => i.slaBreachedAt !== null);
  }
  async existingLevels(itemId: string): Promise<number[]> {
    return this.rows.filter((r) => r.itemId === itemId).map((r) => r.level);
  }
  async tryInsert(row: EscalationRow): Promise<boolean> {
    if (this.rows.some((r) => r.itemId === row.itemId && r.level === row.level)) return false;
    this.rows.push(cloneRow(row));
    return true;
  }
  async pendingNotifications(): Promise<EscalationRow[]> {
    return this.rows.filter((r) => r.notifiedAt === null).map(cloneRow);
  }
  async markNotified(itemId: string, level: number, at: Date): Promise<boolean> {
    const r = this.rows.find((x) => x.itemId === itemId && x.level === level && x.notifiedAt === null);
    if (!r) return false;
    r.notifiedAt = at;
    return true;
  }
  async list(itemId: string): Promise<EscalationRow[]> {
    return this.rows.filter((r) => r.itemId === itemId).map(cloneRow);
  }
}

const opt = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const ECOLS = 'item_id, level, person_id, raci_role, delegation_id, from_person_id, delegated_by, escalated_at, notified_at';

export class PgEscalationRepo implements EscalationRepo {
  constructor(private readonly db: Queryable) {}

  async setChain(queueId: string, entries: ChainEntry[]): Promise<void> {
    await this.db.query('DELETE FROM queue_escalation_chain WHERE queue_id = $1', [queueId]);
    for (const e of entries) {
      await this.db.query('INSERT INTO queue_escalation_chain (queue_id, level, person_id, raci_role, after_minutes) VALUES ($1,$2,$3,$4,$5)', [
        queueId,
        e.level,
        e.personId,
        e.raci,
        e.afterMinutes,
      ]);
    }
  }
  async chain(queueId: string): Promise<ChainEntry[]> {
    const r = await this.db.query(
      'SELECT queue_id, level, person_id, raci_role, after_minutes FROM queue_escalation_chain WHERE queue_id = $1 ORDER BY level',
      [queueId],
    );
    return r.rows.map((x) => ({
      queueId: String(x['queue_id']),
      level: Number(x['level']),
      personId: String(x['person_id']),
      raci: String(x['raci_role']) as RaciCode,
      afterMinutes: Number(x['after_minutes']),
    }));
  }
  async breachedOpenItems(): Promise<ItemRow[]> {
    const r = await this.db.query(
      "SELECT id, queue_id, task_id, kind, priority, state, assignee_person_id, created_at, due_at, sla_breached_at FROM dept_queue_items WHERE state = 'open' AND sla_breached_at IS NOT NULL ORDER BY sla_breached_at, id",
    );
    const d = (v: unknown): Date => new Date(v as string | Date);
    return r.rows.map((x) => ({
      id: String(x['id']),
      queueId: String(x['queue_id']),
      taskId: opt(x['task_id']),
      kind: String(x['kind']),
      priority: String(x['priority']) as ItemRow['priority'],
      state: 'open' as const,
      assigneePersonId: opt(x['assignee_person_id']),
      createdAt: d(x['created_at']),
      dueAt: d(x['due_at']),
      slaBreachedAt: d(x['sla_breached_at']),
    }));
  }
  async existingLevels(itemId: string): Promise<number[]> {
    const r = await this.db.query('SELECT level FROM queue_escalations WHERE item_id = $1', [itemId]);
    return r.rows.map((x) => Number(x['level']));
  }
  async tryInsert(row: EscalationRow): Promise<boolean> {
    const r = await this.db.query(
      `INSERT INTO queue_escalations (item_id, level, person_id, raci_role, delegation_id, from_person_id, delegated_by, escalated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (item_id, level) DO NOTHING RETURNING 1`,
      [row.itemId, row.level, row.personId, row.raci, row.delegationId, row.fromPersonId, row.delegatedBy, row.escalatedAt],
    );
    return r.rows.length > 0;
  }
  private toRow(x: Record<string, unknown>): EscalationRow {
    return {
      itemId: String(x['item_id']),
      level: Number(x['level']),
      personId: String(x['person_id']),
      raci: String(x['raci_role']) as RaciCode,
      delegationId: opt(x['delegation_id']),
      fromPersonId: opt(x['from_person_id']),
      delegatedBy: opt(x['delegated_by']),
      escalatedAt: new Date(x['escalated_at'] as string | Date),
      notifiedAt: x['notified_at'] == null ? null : new Date(x['notified_at'] as string | Date),
    };
  }
  async pendingNotifications(): Promise<EscalationRow[]> {
    const r = await this.db.query(`SELECT ${ECOLS} FROM queue_escalations WHERE notified_at IS NULL ORDER BY escalated_at, item_id, level`);
    return r.rows.map((x) => this.toRow(x));
  }
  async markNotified(itemId: string, level: number, at: Date): Promise<boolean> {
    const r = await this.db.query('UPDATE queue_escalations SET notified_at = $3 WHERE item_id = $1 AND level = $2 AND notified_at IS NULL RETURNING 1', [
      itemId,
      level,
      at,
    ]);
    return r.rows.length > 0;
  }
  async list(itemId: string): Promise<EscalationRow[]> {
    const r = await this.db.query(`SELECT ${ECOLS} FROM queue_escalations WHERE item_id = $1 ORDER BY level`, [itemId]);
    return r.rows.map((x) => this.toRow(x));
  }
}

/** Zrodlo delegacji nad istniejacym DelegationStore (M2-T04): tylko aktywne w oknie czasu. */
export class StoreDelegationSource implements DelegationSource {
  constructor(private readonly store: { listLive(now: Date): Promise<Delegation[]> }) {}
  async activeFrom(personId: string, now: Date): Promise<Delegation[]> {
    return (await this.store.listLive(now)).filter(
      (d) => d.fromPersonId === personId && (d.scope === 'all' || d.scope === 'critical') && d.revokedAt === null && d.validFrom.getTime() <= now.getTime() && now.getTime() < d.validTo.getTime(),
    );
  }
}
