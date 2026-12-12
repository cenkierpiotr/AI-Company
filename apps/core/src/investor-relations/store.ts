import type { Queryable } from '../safety/counter-store.js';
import { InMemoryFlowStore, PgFlowStore, type FlowStore } from '../w53-common/approval-flow.js';
import { insertRow, selectAll, selectOne } from '../w53-common/pg-rows.js';
import type { Announcement, CalendarEntry } from './types.js';

export interface IrStore {
  announcements: FlowStore<Announcement>;
  /** Idempotentnie po (kind, period). */
  insertEntry(e: CalendarEntry): Promise<{ entry: CalendarEntry; created: boolean }>;
  listEntries(): Promise<CalendarEntry[]>;
}

export class InMemoryIrStore implements IrStore {
  readonly announcements = new InMemoryFlowStore<Announcement>((a, b) => a.title === b.title);
  readonly entries = new Map<string, CalendarEntry>();
  async insertEntry(e: CalendarEntry): Promise<{ entry: CalendarEntry; created: boolean }> {
    const dup = [...this.entries.values()].find((x) => x.kind === e.kind && x.period === e.period);
    if (dup) return { entry: dup, created: false };
    this.entries.set(e.id, e);
    return { entry: e, created: true };
  }
  async listEntries(): Promise<CalendarEntry[]> {
    return [...this.entries.values()].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }
}

export class PgIrStore implements IrStore {
  readonly announcements: FlowStore<Announcement>;
  constructor(private readonly db: Queryable) {
    this.announcements = new PgFlowStore<Announcement>(db, 'ir_announcements', ['title']);
  }
  async insertEntry(e: CalendarEntry): Promise<{ entry: CalendarEntry; created: boolean }> {
    const row = await insertRow<CalendarEntry>(this.db, 'ir_report_calendar', e);
    if (row) return { entry: row, created: true };
    const ex = await selectOne<CalendarEntry>(this.db, 'SELECT * FROM ir_report_calendar WHERE kind = $1 AND period = $2', [e.kind, e.period]);
    return { entry: ex ?? e, created: false };
  }
  listEntries(): Promise<CalendarEntry[]> {
    return selectAll<CalendarEntry>(this.db, 'SELECT * FROM ir_report_calendar ORDER BY due_date');
  }
}
