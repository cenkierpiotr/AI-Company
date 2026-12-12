import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { HrStore } from './store.js';
import {
  HR_AGENT_ID,
  HR_OFFER_INTENT,
  LEGAL_BASES,
  ONBOARDING_ITEMS,
  type Candidate,
  type Interview,
  type LeaveRequest,
  type LegalBasis,
  type OnboardingItem,
  type OnboardingRow,
  type Position,
  type Recommendation,
} from './types.js';

export type HrErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class HrError extends Error {
  constructor(
    readonly code: HrErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'HrError';
  }
}

export interface HrActor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export interface HrServiceDeps {
  clock: Clock;
  store: HrStore;
  inbox: InboxSink;
  audit: AuditSink;
  /** Domyslna retencja danych kandydata, dni (1-730). */
  retentionDays?: number;
  newId?: () => string;
}

export const DEFAULT_RETENTION_DAYS = 180;
const DAY = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Rekrutacja, onboarding i urlopy. Rekomendacja agenta nigdy nie zmienia statusu na zatrudnienie ani odrzucenie. */
export class HrService {
  private readonly retentionDays: number;
  private readonly id: () => string;
  constructor(private readonly d: HrServiceDeps) {
    const r = d.retentionDays ?? DEFAULT_RETENTION_DAYS;
    this.retentionDays = Number.isInteger(r) && r >= 1 && r <= 730 ? r : DEFAULT_RETENTION_DAYS;
    this.id = d.newId ?? randomUUID;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }

  private async audit(actor: HrActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }

  private requireHuman(actor: HrActor, what: string): void {
    if (actor.kind !== 'human') throw new HrError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }

  private async mustCandidate(id: string): Promise<Candidate> {
    const c = await this.d.store.getCandidate(id);
    if (!c) throw new HrError('NOT_FOUND', 'Nie znaleziono kandydata.');
    if (c.status === 'anonymized') throw new HrError('CONFLICT', 'Kandydat zanonimizowany.');
    return c;
  }

  async openPosition(title: string, actor: HrActor): Promise<Position> {
    const t = title.trim();
    if (t.length < 1 || t.length > 200) throw new HrError('INVALID', 'Tytul stanowiska: 1-200 znakow.');
    const p: Position = { id: this.id(), title: t, status: 'open', openedAt: this.nowIso() };
    await this.d.store.insertPosition(p);
    await this.audit(actor, 'hr.position.opened', { position_id: p.id });
    return p;
  }

  /** Kandydat z podstawa prawna i terminem retencji; to samo zgloszenie dwa razy zwraca tego samego kandydata. */
  async registerCandidate(input: { positionId: string; personRef: string; legalBasis: LegalBasis; retentionDays?: number }, actor: HrActor): Promise<{ candidate: Candidate; created: boolean }> {
    if (!LEGAL_BASES.includes(input.legalBasis)) throw new HrError('INVALID', 'Brak podstawy prawnej przetwarzania.');
    if (!input.personRef) throw new HrError('INVALID', 'Brak odnosnika do osoby.');
    const pos = await this.d.store.getPosition(input.positionId);
    if (!pos || pos.status !== 'open') throw new HrError('NOT_FOUND', 'Stanowisko nieznane lub zamkniete.');
    const days = input.retentionDays ?? this.retentionDays;
    if (!Number.isInteger(days) || days < 1 || days > 730) throw new HrError('INVALID', 'Retencja: 1-730 dni.');
    const now = this.d.clock.now();
    const res = await this.d.store.insertCandidate({
      id: this.id(),
      positionId: input.positionId,
      personRef: input.personRef,
      legalBasis: input.legalBasis,
      retentionUntil: new Date(now.getTime() + days * DAY).toISOString(),
      status: 'registered',
      recommendation: null,
      decidedBy: null,
      registeredAt: now.toISOString(),
      anonymizedAt: null,
    });
    if (res.created) await this.audit(actor, 'hr.candidate.registered', { candidate_id: res.candidate.id, legal_basis: input.legalBasis });
    return res;
  }

  /** Rekomendacja (advance/hold/reject) tylko zapisana; status najdalej "screened", nigdy "hired"/"rejected". */
  async screenCandidate(candidateId: string, recommendation: Recommendation, actor: HrActor): Promise<Candidate> {
    const c = await this.mustCandidate(candidateId);
    if (c.status !== 'registered' && c.status !== 'screened') throw new HrError('CONFLICT', 'Kandydat jest juz dalej w procesie.');
    const next = await this.d.store.updateCandidate(c.id, { status: 'screened', recommendation });
    await this.audit(actor, 'hr.candidate.screened', { candidate_id: c.id, recommendation });
    return next ?? c;
  }

  /** Odrzucenie kandydata: tylko czlowiek. Dane zostaja do konca retencji, potem anonimizacja. */
  async rejectCandidate(candidateId: string, actor: HrActor): Promise<Candidate> {
    this.requireHuman(actor, 'Odrzucenie kandydata');
    const c = await this.mustCandidate(candidateId);
    const next = await this.d.store.updateCandidate(c.id, { status: 'rejected', decidedBy: actor.id });
    await this.audit(actor, 'hr.candidate.rejected', { candidate_id: c.id });
    return next ?? c;
  }

  async scheduleInterview(candidateId: string, slotAtIso: string, actor: HrActor): Promise<{ interview: Interview; created: boolean }> {
    const c = await this.mustCandidate(candidateId);
    if (c.status === 'rejected' || c.status === 'hired') throw new HrError('CONFLICT', 'Kandydat zamkniety.');
    const t = Date.parse(slotAtIso);
    if (Number.isNaN(t)) throw new HrError('INVALID', 'Zly termin rozmowy.');
    const res = await this.d.store.insertInterview({ id: this.id(), candidateId: c.id, slotAt: new Date(t).toISOString(), status: 'scheduled', createdAt: this.nowIso() });
    if (res.created) {
      if (c.status === 'registered' || c.status === 'screened') await this.d.store.updateCandidate(c.id, { status: 'interview' });
      await this.audit(actor, 'hr.interview.scheduled', { candidate_id: c.id });
    }
    return res;
  }

  /** Propozycja oferty: tylko pozycja w inboxie (intent.hr.offer); bez tresci danych osobowych. Status "offer_proposed", nie "hired". */
  async proposeOffer(candidateId: string, actor: HrActor): Promise<{ intentId: string }> {
    const c = await this.mustCandidate(candidateId);
    if (c.status === 'offer_proposed') throw new HrError('CONFLICT', 'Oferta juz zaproponowana.');
    if (c.status !== 'interview' && c.status !== 'screened') throw new HrError('CONFLICT', 'Oferta wymaga wczesniejszej oceny lub rozmowy.');
    const intentId = this.id();
    await this.d.inbox.enqueue({
      intentId,
      agentId: actor.kind === 'agent' ? actor.id : HR_AGENT_ID,
      type: HR_OFFER_INTENT,
      requiresContentPreview: true,
      payload: { candidate_id: c.id, position_id: c.positionId },
      taint: 'internal',
    });
    await this.d.store.updateCandidate(c.id, { status: 'offer_proposed' });
    await this.audit(actor, 'hr.offer.proposed', { candidate_id: c.id, intent_id: intentId });
    return { intentId };
  }

  /** Decyzja czlowieka w sprawie oferty (po zatwierdzeniu w inboxie): akceptacja = zatrudniony, odmowa = odrzucony. */
  async decideOffer(candidateId: string, accepted: boolean, actor: HrActor): Promise<Candidate> {
    this.requireHuman(actor, 'Decyzja o ofercie');
    const c = await this.mustCandidate(candidateId);
    if (c.status !== 'offer_proposed') throw new HrError('CONFLICT', 'Brak zaproponowanej oferty.');
    const next = await this.d.store.updateCandidate(c.id, { status: accepted ? 'hired' : 'rejected', decidedBy: actor.id });
    await this.audit(actor, accepted ? 'hr.offer.accepted' : 'hr.offer.declined', { candidate_id: c.id });
    return next ?? c;
  }

  /** Widok kandydata dla agenta: tylko agenci domeny HR; agenci sprzedazy i inni nie widza kandydatow. */
  async candidateForAgent(agentDomain: string, candidateId: string): Promise<Candidate | undefined> {
    if (agentDomain !== 'hr') return undefined;
    return this.d.store.getCandidate(candidateId);
  }

  /** Retencja: anonimizuje kandydatow po terminie (poza zatrudnionymi). */
  async runRetention(): Promise<number> {
    const n = await this.d.store.anonymizeExpired(this.nowIso());
    if (n > 0) await this.audit({ kind: 'system', id: 'hr-retention' }, 'hr.retention.anonymized', { count: n });
    return n;
  }

  /** Wniosek RODO o usuniecie osoby: anonimizuje kandydatury i usuwa checklisty oraz urlopy. */
  async eraseSubject(personRef: string, actor: HrActor): Promise<{ candidates: number; records: number }> {
    const candidates = await this.d.store.anonymizeByPerson(personRef, this.nowIso());
    const records = await this.d.store.eraseEmployeeData(personRef);
    await this.audit(actor, 'hr.subject.erased', { candidates, records });
    return { candidates, records };
  }

  /** Checklista onboardingu (konta, sprzedaz sprzetu, szkolenia); idempotentna na osobe. */
  async startOnboarding(personId: string, actor: HrActor): Promise<{ rows: OnboardingRow[]; created: boolean }> {
    if (!personId) throw new HrError('INVALID', 'Brak osoby.');
    const now = this.nowIso();
    const res = await this.d.store.insertOnboarding(ONBOARDING_ITEMS.map((item) => ({ personId, item, status: 'todo' as const, createdAt: now, completedAt: null })));
    if (res.created) await this.audit(actor, 'hr.onboarding.started', { person_id: personId });
    return res;
  }

  async completeOnboardingItem(personId: string, item: OnboardingItem, actor: HrActor): Promise<OnboardingRow> {
    const r = await this.d.store.completeOnboardingItem(personId, item, this.nowIso());
    if (!r) throw new HrError('NOT_FOUND', 'Brak pozycji checklisty.');
    await this.audit(actor, 'hr.onboarding.item_done', { person_id: personId, item });
    return r;
  }

  async requestLeave(input: { personId: string; fromDate: string; toDate: string }, actor: HrActor): Promise<{ leave: LeaveRequest; created: boolean }> {
    if (!DATE_RE.test(input.fromDate) || !DATE_RE.test(input.toDate) || input.toDate < input.fromDate) throw new HrError('INVALID', 'Zly zakres dat urlopu.');
    const res = await this.d.store.insertLeave({ id: this.id(), personId: input.personId, fromDate: input.fromDate, toDate: input.toDate, status: 'requested', decidedBy: null, createdAt: this.nowIso(), decidedAt: null });
    if (res.created) await this.audit(actor, 'hr.leave.requested', { leave_id: res.leave.id });
    return res;
  }

  /** Zatwierdzenie urlopu: czlowiek inny niz wnioskujacy. */
  async approveLeave(leaveId: string, approve: boolean, actor: HrActor): Promise<LeaveRequest> {
    this.requireHuman(actor, 'Decyzja urlopowa');
    const l = await this.d.store.getLeave(leaveId);
    if (!l) throw new HrError('NOT_FOUND', 'Nie znaleziono wniosku.');
    if (l.personId === actor.id) throw new HrError('FORBIDDEN', 'Nie mozna zatwierdzac wlasnego urlopu.');
    const next = await this.d.store.decideLeave(leaveId, approve ? 'approved' : 'rejected', actor.id, this.nowIso());
    if (!next) throw new HrError('CONFLICT', 'Wniosek juz rozpatrzony.');
    await this.audit(actor, approve ? 'hr.leave.approved' : 'hr.leave.rejected', { leave_id: leaveId });
    return next;
  }
}
