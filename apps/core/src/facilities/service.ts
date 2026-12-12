import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { ApprovalFlow } from '../w53-common/approval-flow.js';
import { DomainError, isValidDate, requireHuman, textIn, type Actor } from '../w53-common/errors.js';
import type { FacilitiesStore } from './store.js';
import { FACILITIES_AGENT_ID, FACILITIES_LEASE_INTENT, LEASE_DIRECTIONS, REQUEST_CATEGORIES, type FacilityRequest, type Lease, type LeaseDirection, type RequestCategory } from './types.js';

export interface FacilitiesServiceDeps {
  clock: Clock;
  store: FacilitiesStore;
  inbox: InboxSink;
  audit: AuditSink;
  newId?: () => string;
}

/**
 * Nieruchomosci i biuro: zgloszenia serwisowe (zamykanie tylko czlowiek) oraz umowy najmu jako SZKICE
 * (podpisanie odnotowuje czlowiek inny niz autor). Modul niczego nie zamawia ani nie podpisuje.
 */
export class FacilitiesService {
  private readonly flow: ApprovalFlow<Lease>;
  private readonly id: () => string;
  constructor(private readonly d: FacilitiesServiceDeps) {
    this.id = d.newId ?? randomUUID;
    this.flow = new ApprovalFlow<Lease>({
      clock: d.clock,
      store: d.store.leases,
      inbox: d.inbox,
      audit: d.audit,
      intentType: FACILITIES_LEASE_INTENT,
      auditPrefix: 'facilities.lease',
      moduleAgentId: FACILITIES_AGENT_ID,
      noun: 'Umowa najmu',
      preview: (l) => ({ property: l.property, counterparty: l.counterparty, direction: l.direction, start_date: l.startDate, end_date: l.endDate, doc_ref: l.docRef }),
      newId: this.id,
    });
  }

  /** Zgloszenie serwisowe; ten sam ref drugi raz zwraca istniejace. */
  async reportRequest(input: { ref: string; site: string; category: RequestCategory; description: string }, actor: Actor): Promise<{ request: FacilityRequest; created: boolean }> {
    if (!REQUEST_CATEGORIES.includes(input.category)) throw new DomainError('INVALID', 'Nieznana kategoria zgloszenia.');
    const res = await this.d.store.insertRequest({
      id: this.id(),
      ref: textIn(input.ref, 1, 100, 'Numer zgloszenia'),
      site: textIn(input.site, 1, 200, 'Lokalizacja'),
      category: input.category,
      description: textIn(input.description, 1, 2000, 'Opis'),
      status: 'open',
      reportedBy: actor.id,
      closedBy: null,
      createdAt: this.flow.nowIso(),
      closedAt: null,
    });
    if (res.created) await this.flow.audit(actor, 'request.reported', { request_id: res.request.id, category: input.category });
    return res;
  }

  private async mustRequest(id: string): Promise<FacilityRequest> {
    const r = await this.d.store.getRequest(id);
    if (!r) throw new DomainError('NOT_FOUND', 'Nie znaleziono zgloszenia.');
    return r;
  }

  /** Przyjecie do realizacji (agent lub czlowiek). */
  async startRequest(id: string, actor: Actor): Promise<FacilityRequest> {
    const r = await this.mustRequest(id);
    const next = await this.d.store.transitionRequest(r.id, ['open'], { status: 'in_progress' });
    if (!next) throw new DomainError('CONFLICT', 'Zgloszenie nie jest otwarte.');
    await this.flow.audit(actor, 'request.started', { request_id: r.id });
    return next;
  }

  /** Zamkniecie (wykonane) lub anulowanie: tylko czlowiek. */
  async closeRequest(id: string, outcome: 'done' | 'cancelled', actor: Actor): Promise<FacilityRequest> {
    requireHuman(actor, 'Zamkniecie zgloszenia');
    if (outcome !== 'done' && outcome !== 'cancelled') throw new DomainError('INVALID', 'Wynik: done lub cancelled.');
    const r = await this.mustRequest(id);
    const from = outcome === 'done' ? (['in_progress'] as const) : (['open', 'in_progress'] as const);
    const next = await this.d.store.transitionRequest(r.id, from, { status: outcome, closedBy: actor.id, closedAt: this.flow.nowIso() });
    if (!next) throw new DomainError('CONFLICT', outcome === 'done' ? 'Zamkniecie wymaga zgloszenia w realizacji.' : 'Zgloszenie jest juz zamkniete.');
    await this.flow.audit(actor, `request.${outcome}`, { request_id: r.id });
    return next;
  }
  listRequests(status?: FacilityRequest['status']): Promise<FacilityRequest[]> {
    return this.d.store.listRequests(status);
  }

  async draftLease(input: { property: string; counterparty: string; direction: LeaseDirection; startDate: string; endDate: string; docRef: string }, actor: Actor): Promise<{ lease: Lease; created: boolean }> {
    if (!LEASE_DIRECTIONS.includes(input.direction)) throw new DomainError('INVALID', 'Nieznany kierunek najmu.');
    if (!isValidDate(input.startDate) || !isValidDate(input.endDate)) throw new DomainError('INVALID', 'Daty: poprawny format RRRR-MM-DD.');
    if (input.endDate <= input.startDate) throw new DomainError('INVALID', 'Koniec najmu musi byc po poczatku.');
    const res = await this.flow.create(
      { id: this.id(), property: textIn(input.property, 1, 200, 'Nieruchomosc'), counterparty: textIn(input.counterparty, 1, 200, 'Kontrahent'), direction: input.direction, startDate: input.startDate, endDate: input.endDate, docRef: textIn(input.docRef, 1, 100, 'Dokument'), status: 'draft', draftedBy: actor.id, decidedBy: null, createdAt: this.flow.nowIso(), decidedAt: null, doneAt: null },
      actor,
    );
    return { lease: res.item, created: res.created };
  }
  submitLease(id: string, actor: Actor): Promise<{ intentId: string }> {
    return this.flow.submit(id, actor);
  }
  decideLease(id: string, approve: boolean, actor: Actor): Promise<Lease> {
    return this.flow.decide(id, approve, actor);
  }
  markLeaseSigned(id: string, actor: Actor): Promise<Lease> {
    return this.flow.markDone(id, actor);
  }
  listLeases(status?: Lease['status']): Promise<Lease[]> {
    return this.flow.list(status);
  }

  /** Podpisane umowy konczace sie w ciagu `days` dni od dzis (wlacznie); tylko odczyt. */
  async expiringLeases(days = 90): Promise<Lease[]> {
    if (!Number.isInteger(days) || days < 0 || days > 3650) throw new DomainError('INVALID', 'Okno: 0-3650 dni.');
    const from = this.d.clock.now().toISOString().slice(0, 10);
    const to = new Date(this.d.clock.now().getTime() + days * 86_400_000).toISOString().slice(0, 10);
    return (await this.flow.list('done')).filter((l) => l.endDate >= from && l.endDate <= to);
  }
}
