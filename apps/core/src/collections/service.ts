import { createError, type ActionableError, type AuditSink, type Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { CollectionsStore } from './store.js';
import {
  DUNNING_STEPS,
  DUNNING_THRESHOLDS,
  INTENT_DUNNING_SEND,
  INTENT_SETTLEMENT_APPROVE,
  type Actor,
  type BankTx,
  type DunningDraft,
  type DunningStep,
  type Installment,
  type Receivable,
  type Settlement,
} from './types.js';

export interface CollectionsDeps {
  store: CollectionsStore;
  inbox: InboxSink;
  audit: AuditSink;
  clock: Clock;
  newId: () => string;
}

export type Fail = { ok: false; error: ActionableError };
export type DunningResult =
  | { ok: true; status: 'drafted'; draft: DunningDraft }
  | { ok: true; status: 'none' | 'held' | 'settled' | 'already_drafted'; reason: string };

const DAY_MS = 86_400_000;
const STEP_TEXT: Record<DunningStep, string> = {
  polite: 'Uprzejmie przypominamy o nieuregulowanej należności z faktury {{faktura}}. Prosimy o wpłatę lub kontakt.',
  reminder: 'Ponaglenie: faktura {{faktura}} nadal pozostaje nieopłacona po terminie. Prosimy o pilną wpłatę.',
  demand: 'Wezwanie do zapłaty faktury {{faktura}}. Brak wpłaty może skutkować dalszymi krokami windykacyjnymi.',
};

export class CollectionsService {
  constructor(private readonly d: CollectionsDeps) {}

  private fail(code: 'VALIDATION_FAILED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT', message: string, cid: string): Fail {
    return { ok: false, error: createError({ code, message, correlation_id: cid }) };
  }

  async addReceivable(input: { debtorRef: string; invoiceNumber: string; amountMinor: number; dueDate: string }): Promise<Receivable | null> {
    const r: Receivable = {
      id: this.d.newId(),
      debtorRef: input.debtorRef,
      invoiceNumber: input.invoiceNumber,
      amountMinor: input.amountMinor,
      balanceMinor: input.amountMinor,
      dueDate: input.dueDate,
      status: 'open',
      createdAt: this.d.clock.now().toISOString(),
    };
    return (await this.d.store.insertReceivable(r)) ? r : null;
  }

  /** Nierozliczone naleznosci (saldo > 0). */
  async listOpenReceivables(): Promise<Receivable[]> {
    return (await this.d.store.listOpen()).filter((r) => r.balanceMinor > 0);
  }

  /** Naleznosc po numerze faktury (adapter sprzedazy: idempotencja rejestracji). */
  async findByInvoiceNumber(invoiceNumber: string): Promise<Receivable | null> {
    return (await this.d.store.listOpen()).find((r) => r.invoiceNumber === invoiceNumber) ?? null;
  }

  /** Należności po terminie na dzień `asOf` (data ISO), nierozliczone. */
  async listOverdue(asOf: string): Promise<Array<Receivable & { daysOverdue: number }>> {
    const asOfMs = Date.parse(asOf);
    return (await this.d.store.listOpen())
      .filter((r) => r.balanceMinor > 0)
      .map((r) => ({ ...r, daysOverdue: Math.floor((asOfMs - Date.parse(r.dueDate)) / DAY_MS) }))
      .filter((r) => r.daysOverdue > 0);
  }

  /** Dopasowanie wpłaty po numerze faktury w tytule. Idempotentne po id transakcji. Dopasowana wpłata wstrzymuje windykację do rozksięgowania. */
  async matchIncoming(tx: BankTx): Promise<{ status: 'matched' | 'unmatched' | 'duplicate'; receivableId: string | null }> {
    const prev = await this.d.store.getMatch(tx.id);
    if (prev) return { status: 'duplicate', receivableId: prev.receivableId };
    const target = await this.findByReference(tx.reference);
    const status = target ? 'matched' : 'unmatched';
    await this.d.store.insertMatch({ txId: tx.id, receivableId: target?.id ?? null, amountMinor: tx.amountMinor, status, receivedAt: this.d.clock.now().toISOString() });
    if (!target) {
      await this.d.inbox.enqueue({ intentId: `bank-unmatched:${tx.id}`, agentId: 'collections', type: 'collections.unmatched_payment', requiresContentPreview: false, payload: { txId: tx.id } });
    }
    return { status, receivableId: target?.id ?? null };
  }

  private async findByReference(reference: string): Promise<Receivable | null> {
    for (const r of await this.d.store.listOpen()) if (reference.includes(r.invoiceNumber)) return r;
    return null;
  }

  /** Rozksięgowanie dopasowanej wpłaty: obniża saldo, przy zerze zamyka należność i anuluje szkice. Idempotentne. */
  async applyPayment(txId: string, cid: string): Promise<{ ok: true; balanceMinor: number; status: Receivable['status'] } | Fail> {
    const m = await this.d.store.getMatch(txId);
    if (!m || !m.receivableId) return this.fail('NOT_FOUND', 'Brak dopasowanej wpłaty', cid);
    const r = await this.d.store.getReceivable(m.receivableId);
    if (!r) return this.fail('NOT_FOUND', 'Brak należności', cid);
    if (m.status === 'applied') return { ok: true, balanceMinor: r.balanceMinor, status: r.status };
    const balance = Math.max(0, r.balanceMinor - m.amountMinor);
    const status = balance === 0 ? 'settled' : r.status;
    await this.d.store.updateReceivable(r.id, { balanceMinor: balance, status });
    await this.d.store.updateMatch(txId, 'applied');
    if (status === 'settled') await this.cancelDrafts(r.id);
    await this.d.audit.append({ actor: { kind: 'system', id: 'collections' }, action: 'collections.payment_applied', meta: { receivable_id: r.id, tx_id: txId, correlation_id: cid } });
    return { ok: true, balanceMinor: balance, status };
  }

  private async cancelDrafts(receivableId: string): Promise<void> {
    for (const dr of await this.d.store.draftsFor(receivableId)) if (dr.status === 'draft') await this.d.store.setDraftStatus(dr.id, 'cancelled');
  }

  /** Kolejny krok windykacji (uprzejme, ponaglenie, wezwanie) jako SZKIC do zatwierdzenia przez człowieka; nigdy wysyłka. */
  async scheduleDunning(receivableId: string, cid: string): Promise<DunningResult | Fail> {
    const r = await this.d.store.getReceivable(receivableId);
    if (!r) return this.fail('NOT_FOUND', 'Brak należności', cid);
    if (r.status === 'settled' || r.balanceMinor === 0) return { ok: true, status: 'settled', reason: 'należność rozliczona' };
    const pending = (await this.d.store.matchesFor(r.id)).some((m) => m.status === 'matched');
    if (pending) return { ok: true, status: 'held', reason: 'wpłata dopasowana, czeka na rozksięgowanie' };
    if (r.status === 'in_settlement') return { ok: true, status: 'held', reason: 'trwa ugoda' };
    const days = Math.floor((this.d.clock.now().getTime() - Date.parse(r.dueDate)) / DAY_MS);
    const due = DUNNING_STEPS.filter((s) => days >= DUNNING_THRESHOLDS[s]);
    if (due.length === 0) return { ok: true, status: 'none', reason: 'termin nie minął' };
    const existing = new Set((await this.d.store.draftsFor(r.id)).map((x) => x.step));
    const step = due.find((s) => !existing.has(s));
    if (!step) return { ok: true, status: 'already_drafted', reason: 'szkice wszystkich należnych kroków istnieją' };
    const draft: DunningDraft = {
      id: this.d.newId(),
      receivableId: r.id,
      step,
      status: 'draft',
      body: STEP_TEXT[step].replace('{{faktura}}', r.invoiceNumber),
      createdAt: this.d.clock.now().toISOString(),
    };
    if (!(await this.d.store.insertDraft(draft))) return { ok: true, status: 'already_drafted', reason: 'szkic tego kroku już istnieje' };
    await this.d.inbox.enqueue({
      intentId: draft.id,
      agentId: 'dunning-agent',
      type: INTENT_DUNNING_SEND,
      requiresContentPreview: true,
      payload: { receivableId: r.id, step, body: draft.body },
      taint: 'internal',
    });
    return { ok: true, status: 'drafted', draft };
  }

  /** Propozycja ugody: tylko wpis do inboxu (approval). Saldo się NIE zmienia. */
  async proposeSettlement(actor: Actor, receivableId: string, installments: Installment[], cid: string): Promise<{ ok: true; settlement: Settlement } | Fail> {
    const r = await this.d.store.getReceivable(receivableId);
    if (!r) return this.fail('NOT_FOUND', 'Brak należności', cid);
    if (r.status === 'settled') return this.fail('CONFLICT', 'Należność jest rozliczona', cid);
    const sum = installments.reduce((a, i) => a + i.amountMinor, 0);
    if (installments.length === 0 || installments.some((i) => !Number.isInteger(i.amountMinor) || i.amountMinor <= 0) || sum !== r.balanceMinor) {
      return this.fail('VALIDATION_FAILED', 'Raty muszą być dodatnimi liczbami całkowitymi sumującymi się do salda', cid);
    }
    const s: Settlement = { id: this.d.newId(), receivableId, status: 'proposed', installments, proposedBy: actor.id, decidedBy: null, createdAt: this.d.clock.now().toISOString(), decidedAt: null };
    if (!(await this.d.store.insertSettlement(s))) return this.fail('CONFLICT', 'Dla tej należności istnieje już aktywna ugoda', cid);
    await this.d.inbox.enqueue({
      intentId: s.id,
      agentId: actor.id,
      type: INTENT_SETTLEMENT_APPROVE,
      requiresContentPreview: true,
      payload: { receivableId, installments },
      taint: 'internal',
    });
    return { ok: true, settlement: s };
  }

  /** Decyzja o ugodzie: wyłącznie człowiek, różny od wnioskodawcy (cztery oczy). Agent dostaje FORBIDDEN. */
  async decideSettlement(actor: Actor, settlementId: string, decision: 'approve' | 'reject', cid: string): Promise<{ ok: true; settlement: Settlement } | Fail> {
    if (actor.kind !== 'human') {
      await this.d.audit.append({ actor: { kind: 'agent', id: actor.id }, action: 'collections.settlement_denied', meta: { settlement_id: settlementId, result: 'denied', correlation_id: cid } });
      return this.fail('FORBIDDEN', 'Ugodę zatwierdza wyłącznie człowiek', cid);
    }
    const s = await this.d.store.getSettlement(settlementId);
    if (!s) return this.fail('NOT_FOUND', 'Brak ugody', cid);
    if (s.status !== 'proposed') return this.fail('CONFLICT', 'Ugoda ma już decyzję', cid);
    if (s.proposedBy === actor.id) return this.fail('FORBIDDEN', 'Wnioskodawca nie może zatwierdzić własnej ugody', cid);
    const at = this.d.clock.now().toISOString();
    await this.d.store.decideSettlement(settlementId, decision === 'approve' ? 'approved' : 'rejected', actor.id, at);
    if (decision === 'approve') {
      await this.d.store.updateReceivable(s.receivableId, { status: 'in_settlement' });
      await this.cancelDrafts(s.receivableId);
    }
    await this.d.audit.append({ actor: { kind: 'human', id: actor.id }, action: `collections.settlement_${decision}`, meta: { settlement_id: settlementId, correlation_id: cid } });
    return { ok: true, settlement: { ...s, status: decision === 'approve' ? 'approved' : 'rejected', decidedBy: actor.id, decidedAt: at } };
  }
}
