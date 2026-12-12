import { randomUUID } from 'node:crypto';
import type { Clock } from '@acos/contracts';
import type { Queryable } from '../safety/counter-store.js';
import type { TimerEngine } from '../time/timers.js';
import type { IncidentRow, StatutoryDeadlineRow } from './repos.js';

// M2-T13: rejestr incydentow z zegarem statutory. Art. 33 RODO: zgloszenie do organu nadzorczego
// bez zbednej zwloki, nie pozniej niz w 72 h od stwierdzenia naruszenia. Termin liczony w godzinach
// bezwzglednych i odpalany jako timer `statutory` (nie wstrzymuje go cisza nocna).

export const STATUTORY_TZ = 'Europe/Warsaw';
const HOUR = 3_600_000;
export const UODO_DEADLINE_HOURS = 72;
export const INTERNAL_REVIEW_HOURS = 24;

export type IncidentKind = IncidentRow['kind'];
export type IncidentSeverity = IncidentRow['severity'];
export type DeadlineKind = StatutoryDeadlineRow['kind'];

export interface IncidentInput {
  kind: IncidentKind;
  severity: IncidentSeverity;
}

export interface IncidentStore {
  insertIncident(row: { kind: IncidentKind; severity: IncidentSeverity; detectedAt: Date }): Promise<IncidentRow>;
  insertDeadline(row: { incidentId: string; dueAt: Date; kind: DeadlineKind; tz: string }): Promise<StatutoryDeadlineRow>;
  closeIncident(id: string): Promise<boolean>;
  deadlinesFor(incidentId: string): Promise<StatutoryDeadlineRow[]>;
}

/** Terminy wynikajace z rodzaju i wagi incydentu (godziny od wykrycia). */
export function deadlinePlan(input: IncidentInput): Array<{ kind: DeadlineKind; hours: number }> {
  const plan: Array<{ kind: DeadlineKind; hours: number }> = [];
  if (input.kind === 'data_breach') {
    plan.push({ kind: 'notify_uodo', hours: UODO_DEADLINE_HOURS });
    if (input.severity === 'high') plan.push({ kind: 'notify_subjects', hours: UODO_DEADLINE_HOURS });
  }
  plan.push({ kind: 'internal_review', hours: INTERNAL_REVIEW_HOURS });
  return plan;
}

export interface ReportedIncident {
  incident: IncidentRow;
  deadlines: StatutoryDeadlineRow[];
}

export class IncidentRegistry {
  constructor(
    private readonly clock: Clock,
    private readonly timers: TimerEngine,
    private readonly store: IncidentStore,
  ) {}

  async report(input: IncidentInput): Promise<ReportedIncident> {
    const detectedAt = this.clock.now();
    const incident = await this.store.insertIncident({ ...input, detectedAt });
    const deadlines: StatutoryDeadlineRow[] = [];
    for (const p of deadlinePlan(input)) {
      const dueAt = new Date(detectedAt.getTime() + p.hours * HOUR);
      const row = await this.store.insertDeadline({ incidentId: incident.id, dueAt, kind: p.kind, tz: STATUTORY_TZ });
      this.timers.scheduleStatutory(`${incident.id}:${p.kind}`, dueAt);
      deadlines.push(row);
    }
    return { incident, deadlines };
  }

  async close(incidentId: string): Promise<boolean> {
    const ok = await this.store.closeIncident(incidentId);
    if (!ok) return false;
    for (const d of await this.store.deadlinesFor(incidentId)) this.timers.cancel(`${incidentId}:${d.kind}`);
    return true;
  }
}

export class InMemoryIncidentStore implements IncidentStore {
  private readonly incidents = new Map<string, IncidentRow>();
  private readonly deadlines: StatutoryDeadlineRow[] = [];

  async insertIncident(row: { kind: IncidentKind; severity: IncidentSeverity; detectedAt: Date }): Promise<IncidentRow> {
    const r: IncidentRow = { id: randomUUID(), ...row, status: 'open' };
    this.incidents.set(r.id, r);
    return r;
  }
  async insertDeadline(row: { incidentId: string; dueAt: Date; kind: DeadlineKind; tz: string }): Promise<StatutoryDeadlineRow> {
    const r: StatutoryDeadlineRow = { id: randomUUID(), ...row };
    this.deadlines.push(r);
    return r;
  }
  async closeIncident(id: string): Promise<boolean> {
    const i = this.incidents.get(id);
    if (!i || i.status === 'closed') return false;
    i.status = 'closed';
    return true;
  }
  async deadlinesFor(incidentId: string): Promise<StatutoryDeadlineRow[]> {
    return this.deadlines.filter((d) => d.incidentId === incidentId);
  }
}

export class PgIncidentStore implements IncidentStore {
  constructor(private readonly db: Queryable) {}

  async insertIncident(row: { kind: IncidentKind; severity: IncidentSeverity; detectedAt: Date }): Promise<IncidentRow> {
    const res = await this.db.query(
      `INSERT INTO incidents (kind, severity, detected_at) VALUES ($1, $2, $3)
       RETURNING id, kind, severity, detected_at, status`,
      [row.kind, row.severity, row.detectedAt],
    );
    const r = res.rows[0];
    if (!r) throw new Error('Zapis incydentu nie zwrocil wiersza.');
    return {
      id: String(r['id']),
      kind: r['kind'] as IncidentKind,
      severity: r['severity'] as IncidentSeverity,
      detectedAt: r['detected_at'] as Date,
      status: r['status'] as IncidentRow['status'],
    };
  }

  async insertDeadline(row: { incidentId: string; dueAt: Date; kind: DeadlineKind; tz: string }): Promise<StatutoryDeadlineRow> {
    const res = await this.db.query(
      `INSERT INTO statutory_deadlines (incident_id, due_at, kind, tz) VALUES ($1, $2, $3, $4)
       RETURNING id, incident_id, due_at, kind, tz`,
      [row.incidentId, row.dueAt, row.kind, row.tz],
    );
    const r = res.rows[0];
    if (!r) throw new Error('Zapis terminu nie zwrocil wiersza.');
    return asDeadline(r);
  }

  async closeIncident(id: string): Promise<boolean> {
    const res = await this.db.query(
      `UPDATE incidents SET status = 'closed', updated_at = now() WHERE id = $1 AND status = 'open' RETURNING id`,
      [id],
    );
    return res.rows.length > 0;
  }

  async deadlinesFor(incidentId: string): Promise<StatutoryDeadlineRow[]> {
    const res = await this.db.query(
      `SELECT id, incident_id, due_at, kind, tz FROM statutory_deadlines WHERE incident_id = $1 ORDER BY due_at`,
      [incidentId],
    );
    return res.rows.map(asDeadline);
  }
}

const asDeadline = (r: Record<string, unknown>): StatutoryDeadlineRow => ({
  id: String(r['id']),
  incidentId: String(r['incident_id']),
  dueAt: r['due_at'] as Date,
  kind: r['kind'] as DeadlineKind,
  tz: String(r['tz']),
});
