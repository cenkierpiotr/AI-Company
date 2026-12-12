import { MgmtError, ServiceBase, oneOf, textField, uuidField, type BaseDeps, type MgmtActor } from '../mgmt-kit/index.js';
import type { ItsmStore } from './store.js';
import { ITSM_AGENT_ID, ITSM_CHANGE_INTENT, PRIORITIES, RISKS, SLA_MINUTES, TICKET_KINDS, type Change, type Ticket } from './types.js';

export interface ItsmServiceDeps extends BaseDeps {
  store: ItsmStore;
}

export interface Breach {
  ticket: Ticket;
  overdueMinutes: number;
}

/** ITSM: zgloszenia, incydenty, zmiany, SLA. Agent przyjmuje, prowadzi i rozwiazuje; zamkniecie zgloszenia, zatwierdzenie i wdrozenie zmiany tylko czlowiek. */
export class ItsmService extends ServiceBase {
  private readonly s: ItsmStore;
  constructor(d: ItsmServiceDeps) {
    super(d);
    this.s = d.store;
  }

  /** Idempotentnie po (rodzaj, tytul, zglaszajacy, dzien). Termin SLA z priorytetu. */
  async openTicket(input: { kind: string; title: string; priority: string; requesterRef: string }, actor: MgmtActor): Promise<{ ticket: Ticket; created: boolean }> {
    const priority = oneOf(PRIORITIES, input.priority, 'Priorytet');
    const now = this.base.clock.now();
    const row: Ticket = {
      id: this.id(),
      kind: oneOf(TICKET_KINDS, input.kind, 'Rodzaj zgloszenia'),
      title: textField(input.title, 'Tytul zgloszenia'),
      priority,
      requesterRef: uuidField(input.requesterRef, 'Zglaszajacy'),
      openedOn: this.today(),
      status: 'new',
      dueAt: new Date(now.getTime() + SLA_MINUTES[priority] * 60_000).toISOString(),
      resolvedAt: null,
      closedBy: null,
      closedAt: null,
      createdAt: this.nowIso(),
    };
    const res = await this.s.tickets.insert(row, ['kind', 'title', 'requesterRef', 'openedOn']);
    if (res.created) await this.audit(actor, 'itsm.ticket.opened', { ticket_id: res.row.id, kind: row.kind, priority });
    return { ticket: res.row, created: res.created };
  }

  async startTicket(ticketId: string, actor: MgmtActor): Promise<Ticket> {
    const t = await this.mustTicket(ticketId);
    if (t.status !== 'new') throw new MgmtError('CONFLICT', 'Zgloszenie nie jest nowe.');
    const upd = await this.s.tickets.update(t.id, { status: 'in_progress' }, { status: 'new' });
    if (!upd) throw new MgmtError('CONFLICT', 'Zgloszenie zmienione rownolegle.');
    await this.audit(actor, 'itsm.ticket.started', { ticket_id: t.id });
    return upd;
  }

  /** Rozwiazanie (agent moze); dla zmiany wymaga wdrozonej albo odrzuconej zmiany. */
  async resolveTicket(ticketId: string, actor: MgmtActor): Promise<Ticket> {
    const t = await this.mustTicket(ticketId);
    if (t.status !== 'new' && t.status !== 'in_progress') throw new MgmtError('CONFLICT', 'Zgloszenie juz rozwiazane lub zamkniete.');
    if (t.kind === 'change') {
      const ch = (await this.s.changes.list({ ticketId: t.id }))[0];
      if (!ch || (ch.status !== 'implemented' && ch.status !== 'rejected')) throw new MgmtError('CONFLICT', 'Zmiana nie jest wdrozona ani odrzucona.');
    }
    const upd = await this.s.tickets.update(t.id, { status: 'resolved', resolvedAt: this.nowIso() }, { status: t.status });
    if (!upd) throw new MgmtError('CONFLICT', 'Zgloszenie zmienione rownolegle.');
    await this.audit(actor, 'itsm.ticket.resolved', { ticket_id: t.id });
    return upd;
  }

  /** Zamkniecie: tylko czlowiek, tylko rozwiazanego zgloszenia. */
  async closeTicket(ticketId: string, actor: MgmtActor): Promise<Ticket> {
    this.requireHuman(actor, 'Zamkniecie zgloszenia');
    const t = await this.mustTicket(ticketId);
    if (t.status !== 'resolved') throw new MgmtError('CONFLICT', 'Zgloszenie nie jest rozwiazane.');
    const upd = await this.s.tickets.update(t.id, { status: 'closed', closedBy: actor.id, closedAt: this.nowIso() }, { status: 'resolved' });
    if (!upd) throw new MgmtError('CONFLICT', 'Zgloszenie zmienione rownolegle.');
    await this.audit(actor, 'itsm.ticket.closed', { ticket_id: t.id });
    return upd;
  }

  /** Otwarte zgloszenia po terminie SLA oraz rozwiazane po terminie; od najbardziej opoznionych. */
  async breaches(): Promise<Breach[]> {
    const now = this.base.clock.now().getTime();
    const out: Breach[] = [];
    for (const t of await this.s.tickets.list()) {
      const end = t.status === 'new' || t.status === 'in_progress' ? now : t.resolvedAt ? Date.parse(t.resolvedAt) : now;
      const over = Math.floor((end - Date.parse(t.dueAt)) / 60_000);
      if (over > 0) out.push({ ticket: t, overdueMinutes: over });
    }
    return out.sort((a, b) => b.overdueMinutes - a.overdueMinutes);
  }

  // ---- zmiany ----

  /** Szkic zmiany dla zgloszenia rodzaju change; idempotentnie po zgloszeniu. */
  async draftChange(input: { ticketId: string; risk: string }, actor: MgmtActor): Promise<{ change: Change; created: boolean }> {
    const t = await this.mustTicket(input.ticketId);
    if (t.kind !== 'change') throw new MgmtError('INVALID', 'Zgloszenie nie jest zmiana.');
    if (t.status === 'resolved' || t.status === 'closed') throw new MgmtError('CONFLICT', 'Zgloszenie zakonczone.');
    const res = await this.s.changes.insert({ id: this.id(), ticketId: t.id, risk: oneOf(RISKS, input.risk, 'Ryzyko'), status: 'draft', decidedBy: null, decidedAt: null, createdAt: this.nowIso() }, ['ticketId']);
    if (res.created) await this.audit(actor, 'itsm.change.drafted', { change_id: res.row.id, ticket_id: t.id });
    return { change: res.row, created: res.created };
  }

  /** Propozycja: tylko pozycja w inboxie (intent.itsm.change_approve), status "proposed". */
  async proposeChange(changeId: string, actor: MgmtActor): Promise<{ intentId: string }> {
    const c = await this.mustChange(changeId);
    if (c.status !== 'draft') throw new MgmtError('CONFLICT', 'Zmiana nie jest szkicem.');
    const upd = await this.s.changes.update(c.id, { status: 'proposed' }, { status: 'draft' });
    if (!upd) throw new MgmtError('CONFLICT', 'Zmiana zmieniona rownolegle.');
    const intentId = await this.propose(actor, ITSM_AGENT_ID, ITSM_CHANGE_INTENT, { change_id: c.id, ticket_id: c.ticketId, risk: c.risk });
    await this.audit(actor, 'itsm.change.proposed', { change_id: c.id, intent_id: intentId });
    return { intentId };
  }

  /** Decyzja czlowieka: zatwierdzenie albo odrzucenie (odrzucona jest ostateczna). */
  async decideChange(changeId: string, approve: boolean, actor: MgmtActor): Promise<Change> {
    this.requireHuman(actor, 'Decyzja o zmianie IT');
    const c = await this.mustChange(changeId);
    if (c.status !== 'proposed') throw new MgmtError('CONFLICT', 'Brak zaproponowanej zmiany.');
    const upd = await this.s.changes.update(c.id, { status: approve ? 'approved' : 'rejected', decidedBy: actor.id, decidedAt: this.nowIso() }, { status: 'proposed' });
    if (!upd) throw new MgmtError('CONFLICT', 'Zmiana zmieniona rownolegle.');
    await this.audit(actor, approve ? 'itsm.change.approved' : 'itsm.change.rejected', { change_id: c.id });
    return upd;
  }

  /** Odnotowanie wdrozenia: tylko czlowiek, tylko zatwierdzonej zmiany. */
  async markImplemented(changeId: string, actor: MgmtActor): Promise<Change> {
    this.requireHuman(actor, 'Wdrozenie zmiany IT');
    const c = await this.mustChange(changeId);
    if (c.status !== 'approved') throw new MgmtError('CONFLICT', 'Zmiana nie jest zatwierdzona.');
    const upd = await this.s.changes.update(c.id, { status: 'implemented', decidedBy: actor.id, decidedAt: this.nowIso() }, { status: 'approved' });
    if (!upd) throw new MgmtError('CONFLICT', 'Zmiana zmieniona rownolegle.');
    await this.audit(actor, 'itsm.change.implemented', { change_id: c.id });
    return upd;
  }

  private async mustTicket(id: string): Promise<Ticket> {
    const v = await this.s.tickets.get(uuidField(id, 'Zgloszenie'));
    if (!v) throw new MgmtError('NOT_FOUND', 'Nie znaleziono zgloszenia.');
    return v;
  }
  private async mustChange(id: string): Promise<Change> {
    const v = await this.s.changes.get(uuidField(id, 'Zmiana'));
    if (!v) throw new MgmtError('NOT_FOUND', 'Nie znaleziono zmiany.');
    return v;
  }
}
