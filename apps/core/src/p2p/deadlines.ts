import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { Queryable } from '../safety/counter-store.js';
import type { NotificationDispatcher } from '../notify/dispatcher.js';
import { isValidTimeZone, zonedToUtc } from '../time/zone.js';
import type { FiredTimer, TimerEngine } from '../time/timers.js';

// M3-T06: zegary statutory dla terminow faktury (platnosc, MPP, korekta). Terminy kalendarzowe
// nie podlegaja ciszy nocnej: timer `statutory` odpala dokladnie w terminie, a alarm idzie kanalem
// alarmowym natychmiast (polityka dostarczania z M1-T14). fire_at liczony w UTC z Europe/Warsaw.

export const P2P_TZ = 'Europe/Warsaw';
export const DEFAULT_DUE_TIME = '23:59';
export const P2P_TIMER_PREFIX = 'p2p:';
export type P2pDeadlineKind = 'payment_due' | 'mpp' | 'correction';

/** Alarmy w dniach przed terminem (0 = sam termin). Tylko platnosc ma alarmy wyprzedzajace. */
export const ALERT_OFFSETS: Record<P2pDeadlineKind, readonly number[]> = {
  payment_due: [3, 1, 0],
  mpp: [0],
  correction: [0],
};

export interface DeadlineRow {
  id: string;
  invoiceId: string;
  kind: P2pDeadlineKind;
  alertOffsetDays: number;
  dueAt: Date;
  tz: string;
}

export interface DeadlineStore {
  listByInvoice(invoiceId: string, kind?: P2pDeadlineKind): Promise<DeadlineRow[]>;
  insert(row: Omit<DeadlineRow, 'id'>): Promise<DeadlineRow>;
  deleteByInvoiceKind(invoiceId: string, kind: P2pDeadlineKind): Promise<void>;
  get(id: string): Promise<DeadlineRow | undefined>;
}

export const timerIdFor = (r: Pick<DeadlineRow, 'invoiceId' | 'kind' | 'alertOffsetDays'>): string =>
  `${P2P_TIMER_PREFIX}${r.invoiceId}:${r.kind}:${r.alertOffsetDays}`;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** fire_at (UTC) dla terminu `dueDate` HH:MM w strefie, przesunietego o `offsetDays` dni kalendarzowych wstecz. */
export function computeFireAt(dueDate: string, dueTime: string, offsetDays: number, tz: string): Date {
  const d = DATE_RE.exec(dueDate);
  const t = TIME_RE.exec(dueTime);
  if (!d || !t) throw new Error(`Zly format terminu: data "${dueDate}" (RRRR-MM-DD), godzina "${dueTime}" (HH:MM).`);
  if (!isValidTimeZone(tz)) throw new Error(`Nieznana strefa czasowa: ${tz}`);
  const [y, m, day] = [Number(d[1]), Number(d[2]), Number(d[3])];
  const probe = new Date(Date.UTC(y, m - 1, day));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== day) {
    throw new Error(`Nieistniejaca data kalendarzowa: ${dueDate}`);
  }
  const shifted = new Date(Date.UTC(y, m - 1, day - offsetDays));
  return zonedToUtc(
    {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
      hour: Number(t[1]),
      minute: Number(t[2]),
      second: 0,
    },
    0,
    tz,
  );
}

export interface ScheduleInput {
  kind: P2pDeadlineKind;
  dueDate: string;
  dueTime?: string;
}

export interface P2pDeadlinesDeps {
  clock: Clock;
  timers: TimerEngine;
  store: DeadlineStore;
  audit: AuditSink;
  actor: { kind: 'human' | 'agent' | 'system'; id: string };
  tz?: string;
}

export class P2pDeadlines {
  constructor(private readonly deps: P2pDeadlinesDeps) {}

  private get tz(): string {
    return this.deps.tz ?? P2P_TZ;
  }

  /** Zaklada zegary przy ingescie faktury. Idempotentne: istniejace zegary sa tylko ponownie uzbrojone. */
  async scheduleForInvoice(invoiceId: string, input: ScheduleInput): Promise<DeadlineRow[]> {
    const existing = await this.deps.store.listByInvoice(invoiceId, input.kind);
    if (existing.length > 0) {
      for (const r of existing) this.deps.timers.scheduleStatutory(timerIdFor(r), r.dueAt);
      return existing;
    }
    return this.create(invoiceId, input);
  }

  /** Zmiana terminu faktury (korekta): przelicza zegary, zapisuje audyt. */
  async reschedule(invoiceId: string, input: ScheduleInput): Promise<DeadlineRow[]> {
    const old = await this.deps.store.listByInvoice(invoiceId, input.kind);
    if (old.length === 0) throw new Error(`Brak zegara ${input.kind} dla faktury ${invoiceId}.`);
    const oldMain = old.find((r) => r.alertOffsetDays === 0) ?? old[old.length - 1]!;
    for (const r of old) this.deps.timers.cancel(timerIdFor(r));
    await this.deps.store.deleteByInvoiceKind(invoiceId, input.kind);
    const rows = await this.create(invoiceId, input);
    const newMain = rows.find((r) => r.alertOffsetDays === 0)!;
    await this.deps.audit.append({
      actor: this.deps.actor,
      action: 'p2p.deadline.rescheduled',
      meta: {
        kind: input.kind,
        subject_id: invoiceId,
        from_state: oldMain.dueAt.toISOString(),
        to_state: newMain.dueAt.toISOString(),
      },
    });
    return rows;
  }

  private async create(invoiceId: string, input: ScheduleInput): Promise<DeadlineRow[]> {
    const time = input.dueTime ?? DEFAULT_DUE_TIME;
    const now = this.deps.clock.now().getTime();
    // Walidacja przed zapisem (rzuca przy zlej dacie).
    const planned = ALERT_OFFSETS[input.kind].map((off) => ({ off, at: computeFireAt(input.dueDate, time, off, this.tz) }));
    const rows: DeadlineRow[] = [];
    for (const p of planned) {
      // Alarm wyprzedzajacy, ktorego chwila juz minela (pozny ingest), pomijamy; sam termin zostaje zawsze.
      if (p.off > 0 && p.at.getTime() <= now) continue;
      const row = await this.deps.store.insert({
        invoiceId,
        kind: input.kind,
        alertOffsetDays: p.off,
        dueAt: p.at,
        tz: this.tz,
      });
      this.deps.timers.scheduleStatutory(timerIdFor(row), row.dueAt);
      rows.push(row);
    }
    return rows;
  }
}

export interface EscalatorDeps {
  store: DeadlineStore;
  dispatcher: NotificationDispatcher;
  /** Osoby powiadamiane o terminach (alarm omija kolejke godzin pracy). */
  recipients: readonly string[];
}

/** Zamienia odpalone timery P2P w alarmy dostarczane natychmiast kanalem alarmowym. */
export class DeadlineEscalator {
  constructor(private readonly deps: EscalatorDeps) {}

  async handleFired(fired: readonly FiredTimer[]): Promise<{ escalated: number; ignored: number }> {
    let escalated = 0;
    let ignored = 0;
    for (const f of fired) {
      if (!f.id.startsWith(P2P_TIMER_PREFIX) || f.kind !== 'statutory') {
        ignored++;
        continue;
      }
      const row = await this.findRow(f.id);
      if (!row) {
        ignored++;
        continue;
      }
      for (const personId of this.deps.recipients) {
        await this.deps.dispatcher.notify(personId, { kind: 'statutory_deadline', channel: 'alarm', ref: row.id });
      }
      escalated++;
    }
    return { escalated, ignored };
  }

  private async findRow(timerId: string): Promise<DeadlineRow | undefined> {
    const [invoiceId, kind, off] = timerId.slice(P2P_TIMER_PREFIX.length).split(':');
    if (!invoiceId || !kind || off === undefined) return undefined;
    const rows = await this.deps.store.listByInvoice(invoiceId, kind as P2pDeadlineKind);
    return rows.find((r) => String(r.alertOffsetDays) === off);
  }
}

export class InMemoryDeadlineStore implements DeadlineStore {
  private rows: DeadlineRow[] = [];
  async listByInvoice(invoiceId: string, kind?: P2pDeadlineKind): Promise<DeadlineRow[]> {
    return this.rows
      .filter((r) => r.invoiceId === invoiceId && (kind === undefined || r.kind === kind))
      .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
  }
  async insert(row: Omit<DeadlineRow, 'id'>): Promise<DeadlineRow> {
    const r = { id: randomUUID(), ...row };
    this.rows.push(r);
    return r;
  }
  async deleteByInvoiceKind(invoiceId: string, kind: P2pDeadlineKind): Promise<void> {
    this.rows = this.rows.filter((r) => !(r.invoiceId === invoiceId && r.kind === kind));
  }
  async get(id: string): Promise<DeadlineRow | undefined> {
    return this.rows.find((r) => r.id === id);
  }
}

export class PgDeadlineStore implements DeadlineStore {
  constructor(private readonly db: Queryable) {}

  async listByInvoice(invoiceId: string, kind?: P2pDeadlineKind): Promise<DeadlineRow[]> {
    const res = await this.db.query(
      `SELECT id, invoice_id, kind, alert_offset_days, due_at, tz FROM statutory_deadlines
       WHERE invoice_id = $1 AND ($2::text IS NULL OR kind = $2) ORDER BY due_at`,
      [invoiceId, kind ?? null],
    );
    return res.rows.map(asRow);
  }

  async insert(row: Omit<DeadlineRow, 'id'>): Promise<DeadlineRow> {
    const res = await this.db.query(
      `INSERT INTO statutory_deadlines (invoice_id, kind, alert_offset_days, due_at, tz) VALUES ($1, $2, $3, $4, $5)
       RETURNING id, invoice_id, kind, alert_offset_days, due_at, tz`,
      [row.invoiceId, row.kind, row.alertOffsetDays, row.dueAt, row.tz],
    );
    const r = res.rows[0];
    if (!r) throw new Error('Zapis terminu nie zwrocil wiersza.');
    return asRow(r);
  }

  async deleteByInvoiceKind(invoiceId: string, kind: P2pDeadlineKind): Promise<void> {
    await this.db.query(`DELETE FROM statutory_deadlines WHERE invoice_id = $1 AND kind = $2`, [invoiceId, kind]);
  }

  async get(id: string): Promise<DeadlineRow | undefined> {
    const res = await this.db.query(
      `SELECT id, invoice_id, kind, alert_offset_days, due_at, tz FROM statutory_deadlines WHERE id = $1 AND invoice_id IS NOT NULL`,
      [id],
    );
    const r = res.rows[0];
    return r ? asRow(r) : undefined;
  }
}

const asRow = (r: Record<string, unknown>): DeadlineRow => ({
  id: String(r['id']),
  invoiceId: String(r['invoice_id']),
  kind: r['kind'] as P2pDeadlineKind,
  alertOffsetDays: Number(r['alert_offset_days']),
  dueAt: r['due_at'] as Date,
  tz: String(r['tz']),
});
