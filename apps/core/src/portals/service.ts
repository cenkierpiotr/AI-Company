import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { PortalReadPort, PortalSnapshotItem } from './ports.js';
import type { PortalsStore } from './store.js';
import {
  MAX_SNAPSHOT_ITEMS,
  PORTALS_AGENT_ID,
  PORTALS_DRAFT_REVIEW_INTENT,
  PortalsError,
  REF,
  VIEW_BY_KIND,
  type AccountStatus,
  type Actor,
  type DraftKind,
  type PortalAccount,
  type PortalDraft,
  type PortalKind,
} from './types.js';

export interface PortalsServiceDeps {
  clock: Clock;
  store: PortalsStore;
  inbox: InboxSink;
  audit: AuditSink;
  read: PortalReadPort;
  newId?: () => string;
}

const KINDS: readonly PortalKind[] = ['client', 'supplier', 'candidate'];
const DRAFT_KINDS: readonly DraftKind[] = ['message', 'document_request', 'status_note'];

/**
 * Portale zewnetrzne: odczyt migawek statusow i drafty. NIE ma tu publikacji ani wysylki: draft konczy jako `ready_for_review`
 * (pozycja w inboxie dla czlowieka) albo `discarded`. Odrzucenie robi wylacznie czlowiek.
 */
export class PortalsService {
  private readonly id: () => string;
  constructor(private readonly d: PortalsServiceDeps) {
    this.id = d.newId ?? randomUUID;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }
  private async audit(actor: Actor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }
  private human(actor: Actor, what: string): void {
    if (actor.kind !== 'human') throw new PortalsError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }
  private async activeAccount(id: string): Promise<PortalAccount> {
    const a = await this.d.store.getAccount(id);
    if (!a) throw new PortalsError('NOT_FOUND', 'Nie znaleziono konta portalu.');
    if (a.status !== 'active') throw new PortalsError('CONFLICT', 'Konto portalu jest zawieszone.');
    return a;
  }

  async createAccount(actor: Actor, input: { ref: string; kind: PortalKind; subjectRef: string }): Promise<{ account: PortalAccount; created: boolean }> {
    if (!REF.test(input.ref) || !REF.test(input.subjectRef) || !KINDS.includes(input.kind)) throw new PortalsError('INVALID', 'Niepoprawny kod konta, rodzaj lub podmiot.');
    const res = await this.d.store.insertAccount({ id: this.id(), ref: input.ref, kind: input.kind, subjectRef: input.subjectRef, status: 'active', createdAt: this.nowIso() });
    if (!res.created) {
      const a = res.account;
      if (a.ref !== input.ref || a.kind !== input.kind || a.subjectRef !== input.subjectRef) throw new PortalsError('CONFLICT', 'Konto o tym kodzie lub podmiocie istnieje z innymi danymi.');
      return res;
    }
    await this.audit(actor, 'portals.account.created', { subject_id: res.account.id });
    return res;
  }

  /** Zawieszenie i przywrocenie konta: tylko czlowiek. */
  async setAccountStatus(actor: Actor, accountId: string, to: AccountStatus): Promise<PortalAccount> {
    this.human(actor, 'Zmiana statusu konta portalu');
    if (to !== 'active' && to !== 'suspended') throw new PortalsError('INVALID', 'Status: active lub suspended.');
    const a = await this.d.store.getAccount(accountId);
    if (!a) throw new PortalsError('NOT_FOUND', 'Nie znaleziono konta portalu.');
    if (a.status === to) return a;
    const next = await this.d.store.updateAccountStatus(accountId, a.status, to);
    if (!next) throw new PortalsError('CONFLICT', 'Konto zmienilo status.');
    await this.audit(actor, 'portals.account.status_changed', { subject_id: accountId, status: to });
    return next;
  }

  /** Odczyt migawki statusow widocznej dla podmiotu (tylko aktywne konto); kazdy odczyt trafia do dziennika dostepu. */
  async view(actor: Actor, accountId: string): Promise<{ kind: PortalKind; items: PortalSnapshotItem[] }> {
    const a = await this.activeAccount(accountId);
    const snap = await this.d.read.snapshot({ kind: a.kind, subjectRef: a.subjectRef });
    await this.d.store.appendAccess({ id: this.id(), accountId, viewKind: VIEW_BY_KIND[a.kind], actorId: actor.id, createdAt: this.nowIso() });
    return { kind: a.kind, items: snap.items.slice(0, MAX_SNAPSHOT_ITEMS) };
  }

  async createDraft(actor: Actor, input: { ref: string; accountId: string; draftKind: DraftKind; topicCode: string; noteRef?: string | null }): Promise<{ draft: PortalDraft; created: boolean }> {
    const noteRef = input.noteRef ?? null;
    if (!REF.test(input.ref) || !REF.test(input.topicCode) || !DRAFT_KINDS.includes(input.draftKind) || (noteRef !== null && !REF.test(noteRef))) throw new PortalsError('INVALID', 'Niepoprawny kod, rodzaj, temat lub notatka draftu.');
    await this.activeAccount(input.accountId);
    const res = await this.d.store.insertDraft({ id: this.id(), ref: input.ref, accountId: input.accountId, draftKind: input.draftKind, topicCode: input.topicCode, noteRef, status: 'draft', reviewedBy: null, createdAt: this.nowIso() });
    if (!res.created) {
      const x = res.draft;
      if (x.accountId !== input.accountId || x.draftKind !== input.draftKind || x.topicCode !== input.topicCode || x.noteRef !== noteRef) throw new PortalsError('CONFLICT', 'Draft o tym kodzie istnieje z innymi danymi.');
      return res;
    }
    await this.audit(actor, 'portals.draft.created', { subject_id: res.draft.id });
    return res;
  }

  /** Oddanie draftu do przegladu czlowieka (inbox). Powtorka nie dubluje pozycji (intentId null). */
  async markReadyForReview(actor: Actor, draftId: string): Promise<{ draft: PortalDraft; intentId: string | null }> {
    const dr = await this.d.store.getDraft(draftId);
    if (!dr) throw new PortalsError('NOT_FOUND', 'Nie znaleziono draftu.');
    if (dr.status === 'ready_for_review') return { draft: dr, intentId: null };
    if (dr.status !== 'draft') throw new PortalsError('CONFLICT', 'Draft nie jest w statusie roboczym.');
    const acc = await this.activeAccount(dr.accountId);
    const next = await this.d.store.updateDraft(draftId, 'draft', { status: 'ready_for_review' });
    if (!next) throw new PortalsError('CONFLICT', 'Draft zmienil status.');
    const intentId = this.id();
    await this.d.inbox.enqueue({
      intentId,
      agentId: actor.kind === 'agent' ? actor.id : PORTALS_AGENT_ID,
      type: PORTALS_DRAFT_REVIEW_INTENT,
      requiresContentPreview: true,
      payload: { draft_id: draftId, draft_ref: dr.ref, draft_kind: dr.draftKind, topic_code: dr.topicCode, account_kind: acc.kind },
      taint: 'untrusted',
    });
    await this.audit(actor, 'portals.draft.ready_for_review', { subject_id: draftId, intent_id: intentId });
    return { draft: next, intentId };
  }

  /** Odrzucenie draftu: tylko czlowiek; powtorka na odrzuconym zwraca go bez zmian. */
  async discardDraft(actor: Actor, draftId: string): Promise<PortalDraft> {
    this.human(actor, 'Odrzucenie draftu portalu');
    const dr = await this.d.store.getDraft(draftId);
    if (!dr) throw new PortalsError('NOT_FOUND', 'Nie znaleziono draftu.');
    if (dr.status === 'discarded') return dr;
    const next = await this.d.store.updateDraft(draftId, dr.status, { status: 'discarded', reviewedBy: actor.id });
    if (!next) throw new PortalsError('CONFLICT', 'Draft zmienil status.');
    await this.audit(actor, 'portals.draft.discarded', { subject_id: draftId });
    return next;
  }

  async listDrafts(accountId: string): Promise<PortalDraft[]> {
    if (!(await this.d.store.getAccount(accountId))) throw new PortalsError('NOT_FOUND', 'Nie znaleziono konta portalu.');
    return this.d.store.listDrafts(accountId);
  }
}
