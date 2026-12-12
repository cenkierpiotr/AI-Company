import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { dispatchKey, type SupplierDispatchPort, type SupplierVerificationPort } from './ports.js';
import type { ProcurementStore } from './store.js';
import {
  DATE_RE,
  LOW_SCORE_THRESHOLD,
  MAX_QTY,
  MAX_SUPPLIERS_PER_RFQ,
  PERIOD_RE,
  PROCUREMENT_AGENT_ID,
  PROCUREMENT_CONTRACT_INTENT,
  PROCUREMENT_ORDER_INTENT,
  ProcurementError,
  REF,
  type Actor,
  type PurchaseContract,
  type PurchaseOrder,
  type Quote,
  type Requisition,
  type Rfq,
  type SupplierScore,
} from './types.js';
import { refHash } from '../audit/meta.js';

export interface ProcurementServiceDeps {
  clock: Clock;
  store: ProcurementStore;
  inbox: InboxSink;
  audit: AuditSink;
  verification: SupplierVerificationPort;
  dispatch: SupplierDispatchPort;
  newId?: () => string;
}

const pct = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100;

/**
 * Zakupy: zapotrzebowanie, RFQ, zamowienie, ocena dostawcow, umowy. Agent przygotowuje szkice i propozycje;
 * wyslanie RFQ, zamowienie u dostawcy i podpis umowy wykonuje WYLACZNIE czlowiek (agent dostaje FORBIDDEN).
 */
export class ProcurementService {
  private readonly id: () => string;
  constructor(private readonly d: ProcurementServiceDeps) {
    this.id = d.newId ?? randomUUID;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }
  private today(): string {
    return this.nowIso().slice(0, 10);
  }
  private async audit(actor: Actor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }
  private human(actor: Actor, what: string): void {
    if (actor.kind !== 'human') throw new ProcurementError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }
  private async mustRequisition(id: string): Promise<Requisition> {
    const r = await this.d.store.getRequisition(id);
    if (!r) throw new ProcurementError('NOT_FOUND', 'Nie znaleziono zapotrzebowania.');
    return r;
  }
  private async mustRfq(id: string): Promise<Rfq> {
    const r = await this.d.store.getRfq(id);
    if (!r) throw new ProcurementError('NOT_FOUND', 'Nie znaleziono RFQ.');
    return r;
  }
  private async mustOrder(id: string): Promise<PurchaseOrder> {
    const o = await this.d.store.getOrder(id);
    if (!o) throw new ProcurementError('NOT_FOUND', 'Nie znaleziono zamowienia.');
    return o;
  }
  private async mustVerified(supplierRef: string): Promise<void> {
    if (!(await this.d.verification.isVerified(supplierRef))) throw new ProcurementError('SUPPLIER_NOT_VERIFIED', 'Dostawca nie przeszedl weryfikacji kontrahenta.');
  }

  // --- zapotrzebowanie ---

  /** Szkic zapotrzebowania; ten sam `ref` dwa razy zwraca to samo (inne dane = CONFLICT). */
  async createRequisition(actor: Actor, input: { ref: string; itemRef: string; qty: number; requestedBy: string }): Promise<{ requisition: Requisition; created: boolean }> {
    if (!REF.test(input.ref) || !REF.test(input.itemRef)) throw new ProcurementError('INVALID', 'Niepoprawny kod zapotrzebowania lub towaru.');
    if (!Number.isInteger(input.qty) || input.qty < 1 || input.qty > MAX_QTY) throw new ProcurementError('INVALID', 'Ilosc: liczba calkowita 1-1000000.');
    if (!input.requestedBy) throw new ProcurementError('INVALID', 'Brak wnioskodawcy.');
    const res = await this.d.store.insertRequisition({ id: this.id(), ref: input.ref, itemRef: input.itemRef, qty: input.qty, requestedBy: input.requestedBy, status: 'draft', decidedBy: null, createdAt: this.nowIso() });
    if (!res.created) {
      const e = res.requisition;
      if (e.itemRef !== input.itemRef || e.qty !== input.qty) throw new ProcurementError('CONFLICT', 'Zapotrzebowanie o tym kodzie istnieje z innymi danymi.');
      return res;
    }
    await this.audit(actor, 'procurement.requisition.created', { subject_id: res.requisition.id });
    return res;
  }

  async submitRequisition(actor: Actor, id: string): Promise<Requisition> {
    const r = await this.mustRequisition(id);
    const next = await this.d.store.updateRequisition(id, 'draft', { status: 'submitted' });
    if (!next) throw new ProcurementError('CONFLICT', `Zapotrzebowanie w statusie ${r.status} nie moze byc zlozone.`);
    await this.audit(actor, 'procurement.requisition.submitted', { subject_id: id });
    return next;
  }

  /** Akceptacja zapotrzebowania: tylko czlowiek inny niz wnioskodawca. */
  async decideRequisition(actor: Actor, id: string, approve: boolean): Promise<Requisition> {
    this.human(actor, 'Decyzja o zapotrzebowaniu');
    const r = await this.mustRequisition(id);
    if (r.requestedBy === actor.id) throw new ProcurementError('FORBIDDEN', 'Nie mozna zatwierdzac wlasnego zapotrzebowania.');
    const next = await this.d.store.updateRequisition(id, 'submitted', { status: approve ? 'approved' : 'rejected', decidedBy: actor.id });
    if (!next) throw new ProcurementError('CONFLICT', 'Zapotrzebowanie nie czeka na decyzje.');
    await this.audit(actor, approve ? 'procurement.requisition.approved' : 'procurement.requisition.rejected', { subject_id: id });
    return next;
  }

  // --- RFQ ---

  /** Szkic RFQ do zatwierdzonego zapotrzebowania; dostawcy zdeduplikowani, kazdy po weryfikacji. Jeden RFQ na zapotrzebowanie. */
  async createRfq(actor: Actor, requisitionId: string, supplierRefs: string[]): Promise<{ rfq: Rfq; created: boolean }> {
    const req = await this.mustRequisition(requisitionId);
    if (req.status !== 'approved') throw new ProcurementError('CONFLICT', 'RFQ wymaga zatwierdzonego zapotrzebowania.');
    const refs = [...new Set(supplierRefs)];
    if (refs.length < 1 || refs.length > MAX_SUPPLIERS_PER_RFQ) throw new ProcurementError('INVALID', `RFQ: 1-${MAX_SUPPLIERS_PER_RFQ} dostawcow.`);
    if (refs.some((s) => !REF.test(s))) throw new ProcurementError('INVALID', 'Niepoprawny kod dostawcy.');
    for (const s of refs) await this.mustVerified(s);
    const res = await this.d.store.insertRfq({ id: this.id(), requisitionId, supplierRefs: refs.sort(), status: 'draft', sentBy: null, createdAt: this.nowIso() });
    if (res.created) await this.audit(actor, 'procurement.rfq.drafted', { subject_id: res.rfq.id, suppliers: refs.length });
    return res;
  }

  /** Wyslanie RFQ do dostawcow (akcja na zewnatrz): tylko czlowiek; powtorka nie wysyla ponownie. */
  async sendRfq(actor: Actor, rfqId: string): Promise<Rfq> {
    this.human(actor, 'Wyslanie RFQ');
    const rfq = await this.mustRfq(rfqId);
    if (rfq.status === 'sent') return rfq;
    for (const s of rfq.supplierRefs) await this.mustVerified(s);
    for (const s of rfq.supplierRefs) {
      try {
        await this.d.dispatch.sendRfq({ rfqId, supplierRef: s, idempotencyKey: dispatchKey('rfq', rfqId, s) });
      } catch {
        throw new ProcurementError('DISPATCH_FAILED', 'Nie udalo sie wyslac RFQ; ponow (wysylka jest idempotentna).');
      }
    }
    const next = await this.d.store.markRfqSent(rfqId, actor.id);
    await this.audit(actor, 'procurement.rfq.sent', { subject_id: rfqId });
    return next ?? { ...rfq, status: 'sent', sentBy: actor.id };
  }

  /** Oferta dostawcy (czas realizacji, bez ceny). Powtorka z tymi samymi danymi jest idempotentna, inne dane = CONFLICT. */
  async recordQuote(actor: Actor, rfqId: string, supplierRef: string, leadTimeDays: number): Promise<{ quote: Quote; created: boolean }> {
    const rfq = await this.mustRfq(rfqId);
    if (rfq.status !== 'sent') throw new ProcurementError('CONFLICT', 'Oferty tylko do wyslanego RFQ.');
    if (!rfq.supplierRefs.includes(supplierRef)) throw new ProcurementError('INVALID', 'Dostawca nie jest adresatem tego RFQ.');
    if (!Number.isInteger(leadTimeDays) || leadTimeDays < 1 || leadTimeDays > 365) throw new ProcurementError('INVALID', 'Czas realizacji: 1-365 dni.');
    const res = await this.d.store.insertQuote({ rfqId, supplierRef, leadTimeDays, createdAt: this.nowIso() });
    if (!res.created && res.quote.leadTimeDays !== leadTimeDays) throw new ProcurementError('CONFLICT', 'Oferta tego dostawcy juz istnieje z innym terminem.');
    if (res.created) await this.audit(actor, 'procurement.quote.recorded', { subject_id: rfqId, ref_hash: refHash(supplierRef) });
    return res;
  }

  // --- zamowienie ---

  /** Propozycja zamowienia (szkic + pozycja w inboxie intent.procurement.order). Nic nie trafia do dostawcy. Idempotentne po zapotrzebowaniu. */
  async proposeOrder(actor: Actor, rfqId: string, supplierRef: string, poRef: string): Promise<{ order: PurchaseOrder; created: boolean; intentId: string | null }> {
    if (!REF.test(poRef)) throw new ProcurementError('INVALID', 'Niepoprawny numer zamowienia.');
    const rfq = await this.mustRfq(rfqId);
    if (rfq.status !== 'sent') throw new ProcurementError('CONFLICT', 'Zamowienie wymaga wyslanego RFQ.');
    if (!(await this.d.store.getQuote(rfqId, supplierRef))) throw new ProcurementError('INVALID', 'Brak oferty tego dostawcy w RFQ.');
    await this.mustVerified(supplierRef);
    const res = await this.d.store.insertOrder({ id: this.id(), poRef, requisitionId: rfq.requisitionId, rfqId, supplierRef, status: 'draft', decidedBy: null, dispatchRef: null, createdAt: this.nowIso() });
    if (!res.created) {
      if (res.order.supplierRef !== supplierRef) throw new ProcurementError('CONFLICT', 'Dla tego zapotrzebowania istnieje zamowienie u innego dostawcy.');
      return { ...res, intentId: null };
    }
    const latest = await this.latestScore(supplierRef);
    const intentId = this.id();
    await this.d.inbox.enqueue({
      intentId,
      agentId: actor.kind === 'agent' ? actor.id : PROCUREMENT_AGENT_ID,
      type: PROCUREMENT_ORDER_INTENT,
      requiresContentPreview: true,
      payload: { order_id: res.order.id, po_ref: poRef, ref_hash: refHash(supplierRef), low_score: latest !== undefined && latest.score < LOW_SCORE_THRESHOLD },
      taint: 'internal',
    });
    await this.audit(actor, 'procurement.order.proposed', { subject_id: res.order.id, intent_id: intentId });
    return { ...res, intentId };
  }

  /** Decyzja o zamowieniu: tylko czlowiek. Akceptacja wysyla zamowienie przez port (idempotentnie); porazka portu zostawia status `approved` do ponowienia. */
  async decideOrder(actor: Actor, orderId: string, approve: boolean): Promise<PurchaseOrder> {
    this.human(actor, 'Decyzja o zamowieniu');
    const o = await this.mustOrder(orderId);
    if (!approve) {
      const rej = await this.d.store.updateOrder(orderId, 'draft', { status: 'rejected', decidedBy: actor.id });
      if (!rej) throw new ProcurementError('CONFLICT', 'Zamowienie nie czeka na decyzje.');
      await this.audit(actor, 'procurement.order.rejected', { subject_id: orderId });
      return rej;
    }
    let cur: PurchaseOrder = o;
    if (o.status === 'draft') {
      const appr = await this.d.store.updateOrder(orderId, 'draft', { status: 'approved', decidedBy: actor.id });
      if (!appr) throw new ProcurementError('CONFLICT', 'Zamowienie nie czeka na decyzje.');
      cur = appr;
      await this.audit(actor, 'procurement.order.approved', { subject_id: orderId });
    } else if (o.status !== 'approved') {
      throw new ProcurementError('CONFLICT', 'Zamowienie juz rozpatrzone.');
    }
    await this.mustVerified(cur.supplierRef);
    let receipt;
    try {
      receipt = await this.d.dispatch.placeOrder({ poRef: cur.poRef, supplierRef: cur.supplierRef, idempotencyKey: dispatchKey('order', cur.id, cur.supplierRef) });
    } catch {
      throw new ProcurementError('DISPATCH_FAILED', 'Nie udalo sie przekazac zamowienia; zatwierdz ponownie, aby ponowic (wysylka idempotentna).');
    }
    const sent = await this.d.store.updateOrder(orderId, 'approved', { status: 'sent', dispatchRef: receipt.dispatchRef });
    await this.d.store.updateRequisition(cur.requisitionId, 'approved', { status: 'ordered' });
    await this.audit(actor, 'procurement.order.sent', { subject_id: orderId, dispatch_ref: receipt.dispatchRef });
    return sent ?? { ...cur, status: 'sent', dispatchRef: receipt.dispatchRef };
  }

  // --- ocena dostawcow ---

  /** Ocena okresowa: score = 60% terminowosc + 40% jakosc. Jedna na (dostawca, miesiac); inne dane dla tego samego okresu = CONFLICT. */
  async recordScore(actor: Actor, input: { supplierRef: string; period: string; onTimePct: number; qualityPct: number }): Promise<{ score: SupplierScore; created: boolean }> {
    if (!REF.test(input.supplierRef) || !PERIOD_RE.test(input.period)) throw new ProcurementError('INVALID', 'Niepoprawny dostawca lub okres (RRRR-MM).');
    if (!pct(input.onTimePct) || !pct(input.qualityPct)) throw new ProcurementError('INVALID', 'Wskazniki: liczby calkowite 0-100.');
    const score = Math.round((input.onTimePct * 6 + input.qualityPct * 4) / 10);
    const res = await this.d.store.insertScore({ supplierRef: input.supplierRef, period: input.period, onTimePct: input.onTimePct, qualityPct: input.qualityPct, score, createdAt: this.nowIso() });
    if (!res.created && (res.score.onTimePct !== input.onTimePct || res.score.qualityPct !== input.qualityPct)) throw new ProcurementError('CONFLICT', 'Ocena za ten okres juz istnieje z innymi wartosciami.');
    if (res.created) await this.audit(actor, 'procurement.score.recorded', { subject_id: input.supplierRef, period: input.period, score });
    return res;
  }

  private async latestScore(supplierRef: string): Promise<SupplierScore | undefined> {
    return (await this.d.store.listScores()).filter((s) => s.supplierRef === supplierRef).sort((a, b) => b.period.localeCompare(a.period))[0];
  }

  /** Ranking: najnowsza ocena kazdego dostawcy, malejaco; remis rozstrzyga kod dostawcy. */
  async ranking(): Promise<SupplierScore[]> {
    const latest = new Map<string, SupplierScore>();
    for (const s of await this.d.store.listScores()) {
      const cur = latest.get(s.supplierRef);
      if (!cur || s.period > cur.period) latest.set(s.supplierRef, s);
    }
    return [...latest.values()].sort((a, b) => b.score - a.score || a.supplierRef.localeCompare(b.supplierRef));
  }

  // --- umowy zakupowe ---

  async draftContract(actor: Actor, input: { ref: string; supplierRef: string; validFrom: string; validTo: string }): Promise<{ contract: PurchaseContract; created: boolean }> {
    if (!REF.test(input.ref) || !REF.test(input.supplierRef)) throw new ProcurementError('INVALID', 'Niepoprawny kod umowy lub dostawcy.');
    if (!DATE_RE.test(input.validFrom) || !DATE_RE.test(input.validTo) || input.validTo < input.validFrom) throw new ProcurementError('INVALID', 'Zly zakres dat waznosci umowy.');
    const res = await this.d.store.insertContract({ id: this.id(), ref: input.ref, supplierRef: input.supplierRef, validFrom: input.validFrom, validTo: input.validTo, status: 'draft', signedBy: null, createdAt: this.nowIso() });
    if (!res.created) {
      const c = res.contract;
      if (c.supplierRef !== input.supplierRef || c.validFrom !== input.validFrom || c.validTo !== input.validTo) throw new ProcurementError('CONFLICT', 'Umowa o tym kodzie istnieje z innymi danymi.');
      return res;
    }
    await this.audit(actor, 'procurement.contract.drafted', { subject_id: res.contract.id });
    return res;
  }

  /** Propozycja podpisu: pozycja inboxu intent.procurement.contract_sign; sama nie podpisuje. */
  async proposeContractSignature(actor: Actor, contractId: string): Promise<{ contract: PurchaseContract; intentId: string }> {
    const c = await this.d.store.getContract(contractId);
    if (!c) throw new ProcurementError('NOT_FOUND', 'Nie znaleziono umowy.');
    await this.mustVerified(c.supplierRef);
    const next = await this.d.store.updateContract(contractId, 'draft', { status: 'signature_proposed' });
    if (!next) throw new ProcurementError('CONFLICT', 'Umowa nie jest szkicem.');
    const intentId = this.id();
    await this.d.inbox.enqueue({
      intentId,
      agentId: actor.kind === 'agent' ? actor.id : PROCUREMENT_AGENT_ID,
      type: PROCUREMENT_CONTRACT_INTENT,
      requiresContentPreview: true,
      payload: { contract_id: contractId, supplier_ref: c.supplierRef },
      taint: 'internal',
    });
    await this.audit(actor, 'procurement.contract.signature_proposed', { subject_id: contractId, intent_id: intentId });
    return { contract: next, intentId };
  }

  /** Podpis umowy: tylko czlowiek, tylko po propozycji. Agent = FORBIDDEN. */
  async signContract(actor: Actor, contractId: string): Promise<PurchaseContract> {
    this.human(actor, 'Podpis umowy');
    const c = await this.d.store.getContract(contractId);
    if (!c) throw new ProcurementError('NOT_FOUND', 'Nie znaleziono umowy.');
    const next = await this.d.store.updateContract(contractId, 'signature_proposed', { status: 'signed', signedBy: actor.id });
    if (!next) throw new ProcurementError('CONFLICT', 'Umowa nie czeka na podpis.');
    await this.audit(actor, 'procurement.contract.signed', { subject_id: contractId });
    return next;
  }

  async terminateContract(actor: Actor, contractId: string): Promise<PurchaseContract> {
    this.human(actor, 'Wypowiedzenie umowy');
    const next = await this.d.store.updateContract(contractId, 'signed', { status: 'terminated' });
    if (!next) throw new ProcurementError('CONFLICT', 'Tylko podpisana umowa moze zostac wypowiedziana.');
    await this.audit(actor, 'procurement.contract.terminated', { subject_id: contractId });
    return next;
  }

  /** Podpisane umowy wygasajace w ciagu `withinDays` dni (wlacznie z dzisiejszym dniem); wygasle nie sa zwracane. */
  async expiringContracts(withinDays: number): Promise<PurchaseContract[]> {
    if (!Number.isInteger(withinDays) || withinDays < 0 || withinDays > 3650) throw new ProcurementError('INVALID', 'Horyzont: 0-3650 dni.');
    const today = this.today();
    const limit = new Date(Date.parse(`${today}T00:00:00Z`) + withinDays * 86_400_000).toISOString().slice(0, 10);
    return (await this.d.store.listContracts()).filter((c) => c.status === 'signed' && c.validTo >= today && c.validTo <= limit).sort((a, b) => a.validTo.localeCompare(b.validTo));
  }
}
