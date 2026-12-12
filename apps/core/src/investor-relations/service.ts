import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { ApprovalFlow } from '../w53-common/approval-flow.js';
import { DomainError, isValidDate, textIn, type Actor } from '../w53-common/errors.js';
import type { IrStore } from './store.js';
import { IR_AGENT_ID, IR_PUBLISH_INTENT, REPORT_KINDS, type Announcement, type CalendarEntry, type ReportKind } from './types.js';

export interface IrServiceDeps {
  clock: Clock;
  store: IrStore;
  inbox: InboxSink;
  audit: AuditSink;
  newId?: () => string;
}

/**
 * Relacje inwestorskie: szkice komunikatow i kalendarz raportow. Publikacja wylacznie decyzja czlowieka innego niz autor;
 * sam modul niczego nie wysyla na zewnatrz.
 */
export class IrService {
  private readonly flow: ApprovalFlow<Announcement>;
  private readonly id: () => string;
  constructor(private readonly d: IrServiceDeps) {
    this.id = d.newId ?? randomUUID;
    this.flow = new ApprovalFlow<Announcement>({
      clock: d.clock,
      store: d.store.announcements,
      inbox: d.inbox,
      audit: d.audit,
      intentType: IR_PUBLISH_INTENT,
      auditPrefix: 'ir.announcement',
      moduleAgentId: IR_AGENT_ID,
      noun: 'Komunikat',
      preview: (a) => ({ title: a.title, body: a.body }),
      newId: this.id,
    });
  }

  async draftAnnouncement(input: { title: string; body: string }, actor: Actor): Promise<{ announcement: Announcement; created: boolean }> {
    const res = await this.flow.create(
      { id: this.id(), title: textIn(input.title, 1, 200, 'Tytul'), body: textIn(input.body, 1, 8000, 'Tresc'), status: 'draft', draftedBy: actor.id, decidedBy: null, createdAt: this.flow.nowIso(), decidedAt: null, doneAt: null },
      actor,
    );
    return { announcement: res.item, created: res.created };
  }
  submitForApproval(id: string, actor: Actor): Promise<{ intentId: string }> {
    return this.flow.submit(id, actor);
  }
  decide(id: string, approve: boolean, actor: Actor): Promise<Announcement> {
    return this.flow.decide(id, approve, actor);
  }
  markPublished(id: string, actor: Actor): Promise<Announcement> {
    return this.flow.markDone(id, actor);
  }
  list(status?: Announcement['status']): Promise<Announcement[]> {
    return this.flow.list(status);
  }

  /** Wpis kalendarza raportow; ten sam rodzaj i okres drugi raz zwraca istniejacy wpis. */
  async addCalendarEntry(input: { kind: ReportKind; period: string; dueDate: string; note?: string }, actor: Actor): Promise<{ entry: CalendarEntry; created: boolean }> {
    if (!REPORT_KINDS.includes(input.kind)) throw new DomainError('INVALID', 'Nieznany rodzaj raportu.');
    if (!isValidDate(input.dueDate)) throw new DomainError('INVALID', 'Termin: poprawna data RRRR-MM-DD.');
    const entry: CalendarEntry = { id: this.id(), kind: input.kind, period: textIn(input.period, 1, 20, 'Okres'), dueDate: input.dueDate, note: (input.note ?? '').trim().slice(0, 500), createdAt: this.flow.nowIso() };
    const res = await this.d.store.insertEntry(entry);
    if (res.created) await this.flow.audit(actor, 'calendar.added', { entry_id: res.entry.id, kind: entry.kind });
    return res;
  }

  /** Raporty z terminem w ciagu `days` dni od dzis (wlacznie); tylko odczyt. */
  async upcoming(days = 30): Promise<CalendarEntry[]> {
    if (!Number.isInteger(days) || days < 0 || days > 730) throw new DomainError('INVALID', 'Okno: 0-730 dni.');
    const from = this.d.clock.now().toISOString().slice(0, 10);
    const to = new Date(this.d.clock.now().getTime() + days * 86_400_000).toISOString().slice(0, 10);
    return (await this.d.store.listEntries()).filter((e) => e.dueDate >= from && e.dueDate <= to);
  }
}
