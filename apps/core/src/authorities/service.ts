import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { AuthorityStore } from './store.js';
import { AUTHORITY_AGENT_ID, AUTHORITY_SUBMIT_INTENT, FILING_KINDS, type AuthorityPorts, type Deadline, type Filing, type FilingKind, type LedgerRow } from './types.js';

export type AuthorityErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class AuthorityError extends Error {
  constructor(
    readonly code: AuthorityErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AuthorityError';
  }
}

export interface AuthorityActor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export interface AuthorityServiceDeps {
  clock: Clock;
  store: AuthorityStore;
  ports: AuthorityPorts;
  inbox: InboxSink;
  audit: AuditSink;
  newId?: () => string;
}

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Mapuje wiersze ksiegi na payload JPK: wylacznie pola z ksiag (nic spoza nich nie trafia do szkicu). */
export function ledgerToJpkPayload(rows: readonly LedgerRow[]): { entries: LedgerRow[] } {
  return { entries: rows.map((r) => ({ docNo: r.docNo, counterpartyNip: r.counterpartyNip, netMinor: r.netMinor, vatMinor: r.vatMinor, side: r.side })) };
}

/**
 * Zgloszenia do urzedow. Agent przygotowuje szkic i wnosi o zatwierdzenie; zlozenie (`decide`)
 * robi wylacznie czlowiek, a konektor dodatkowo odmawia bez approvedBy.
 */
export class AuthorityService {
  private readonly id: () => string;
  constructor(private readonly d: AuthorityServiceDeps) {
    this.id = d.newId ?? randomUUID;
  }

  private async audit(actor: AuthorityActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }

  private async must(id: string): Promise<Filing> {
    const f = await this.d.store.getFiling(id);
    if (!f) throw new AuthorityError('NOT_FOUND', 'Nie znaleziono zgloszenia.');
    return f;
  }

  /** Szkic zgloszenia (idempotentny: ta sama tresc i okres daje to samo zgloszenie). Nic nie wychodzi do urzedu. */
  async prepare(kind: FilingKind, period: string, payload: unknown, actor: AuthorityActor): Promise<{ filing: Filing; created: boolean }> {
    if (!FILING_KINDS.includes(kind)) throw new AuthorityError('INVALID', 'Nieznany rodzaj zgloszenia.');
    if (!PERIOD_RE.test(period)) throw new AuthorityError('INVALID', 'Okres w formacie RRRR-MM.');
    let draft;
    try {
      draft = await this.d.ports[kind].prepareFiling(period, payload);
    } catch (e) {
      throw new AuthorityError('INVALID', `Szkic odrzucony: ${(e as { code?: string }).code ?? 'blad'}`);
    }
    const f: Filing = { id: this.id(), kind, period, draftId: draft.draftId, payloadSha256: draft.payloadSha256, entryCount: draft.entryCount, status: 'draft', intentId: null, decidedBy: null, receiptRef: null, createdAt: this.d.clock.now().toISOString(), decidedAt: null };
    const r = await this.d.store.insertFiling(f);
    if (r.created) await this.audit(actor, 'authority.filing.drafted', { filing_id: r.filing.id, kind, period });
    return r;
  }

  /** Wniosek o zatwierdzenie zlozenia (pozycja inboxu intent.authority.submit). */
  async requestApproval(filingId: string, actor: AuthorityActor): Promise<{ intentId: string }> {
    const f = await this.must(filingId);
    if (f.status !== 'draft') throw new AuthorityError('CONFLICT', 'Zgloszenie nie jest szkicem.');
    const intentId = this.id();
    await this.d.inbox.enqueue({
      intentId,
      agentId: actor.kind === 'agent' ? actor.id : AUTHORITY_AGENT_ID,
      type: AUTHORITY_SUBMIT_INTENT,
      requiresContentPreview: true,
      payload: { filing_id: f.id, kind: f.kind, period: f.period, entry_count: f.entryCount },
      taint: 'internal',
    });
    await this.d.store.updateFiling(f.id, { status: 'pending_approval', intentId });
    await this.audit(actor, 'authority.filing.approval_requested', { filing_id: f.id, intent_id: intentId });
    return { intentId };
  }

  /** Decyzja czlowieka: zatwierdzenie sklada zgloszenie (przez konektor z approvedBy), odmowa je odrzuca. */
  async decide(filingId: string, approve: boolean, actor: AuthorityActor): Promise<Filing> {
    if (actor.kind !== 'human') throw new AuthorityError('FORBIDDEN', 'Zlozenie do urzedu: wymagana decyzja czlowieka.');
    const f = await this.must(filingId);
    if (f.status !== 'pending_approval') throw new AuthorityError('CONFLICT', 'Brak wniosku o zatwierdzenie.');
    const now = this.d.clock.now().toISOString();
    if (!approve) {
      const r = await this.d.store.updateFiling(f.id, { status: 'rejected', decidedBy: actor.id, decidedAt: now });
      await this.audit(actor, 'authority.filing.rejected', { filing_id: f.id });
      return r ?? f;
    }
    let receipt;
    try {
      receipt = await this.d.ports[f.kind].submit(f.draftId, actor.id);
    } catch (e) {
      await this.audit(actor, 'authority.filing.submit_failed', { filing_id: f.id, code: (e as { code?: string }).code ?? 'blad' });
      throw new AuthorityError('CONFLICT', 'Zlozenie nieudane.');
    }
    const r = await this.d.store.updateFiling(f.id, { status: 'submitted', decidedBy: actor.id, decidedAt: now, receiptRef: receipt.receiptRef });
    await this.d.store.markDeadlineFiled(f.kind, f.period, f.id);
    await this.audit(actor, 'authority.filing.submitted', { filing_id: f.id, kind: f.kind, period: f.period });
    return r ?? f;
  }

  async addDeadline(kind: FilingKind, period: string, dueDate: string, actor: AuthorityActor): Promise<{ deadline: Deadline; created: boolean }> {
    if (!FILING_KINDS.includes(kind) || !PERIOD_RE.test(period) || !DATE_RE.test(dueDate)) throw new AuthorityError('INVALID', 'Niepoprawny termin.');
    const r = await this.d.store.upsertDeadline({ id: this.id(), kind, period, dueDate, status: 'open', filingId: null, createdAt: this.d.clock.now().toISOString() });
    if (r.created) await this.audit(actor, 'authority.deadline.added', { kind, period, due_date: dueDate });
    return r;
  }

  /** Otwarte terminy przypadajace w ciagu `withinDays` dni (wlacznie z przeterminowanymi). */
  async dueSoon(withinDays: number): Promise<Deadline[]> {
    const limit = new Date(this.d.clock.now().getTime() + withinDays * 86_400_000).toISOString().slice(0, 10);
    return (await this.d.store.listOpenDeadlines()).filter((x) => x.dueDate <= limit);
  }
}
