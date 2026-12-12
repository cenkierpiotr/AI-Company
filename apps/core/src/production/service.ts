import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { startKey, type ProductionExecutionPort } from './ports.js';
import type { ProductionStore } from './store.js';
import {
  DATE_RE,
  MAX_BOM_LINES,
  MAX_COMPONENT_QTY,
  MAX_QTY,
  PRODUCTION_AGENT_ID,
  PRODUCTION_CLOSE_INTENT,
  PRODUCTION_RELEASE_INTENT,
  ProductionError,
  REF,
  type Actor,
  type Bom,
  type BomLine,
  type ProdOrder,
  type Settlement,
} from './types.js';

export interface ProductionServiceDeps {
  clock: Clock;
  store: ProductionStore;
  inbox: InboxSink;
  audit: AuditSink;
  execution: ProductionExecutionPort;
  newId?: () => string;
}

const qtyOk = (n: unknown, min: number, max: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
const validDate = (s: string): boolean => DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/**
 * Produkcja: BOM, zlecenia, plan, rozliczenie. Agent tworzy BOM i zlecenia, planuje i proponuje uruchomienie;
 * uruchomienie (port MES) i zamkniecie zlecenia wykonuje WYLACZNIE czlowiek (agent dostaje FORBIDDEN).
 */
export class ProductionService {
  private readonly id: () => string;
  constructor(private readonly d: ProductionServiceDeps) {
    this.id = d.newId ?? randomUUID;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }
  private async audit(actor: Actor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }
  private human(actor: Actor, what: string): void {
    if (actor.kind !== 'human') throw new ProductionError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }
  private async mustOrder(id: string): Promise<ProdOrder> {
    const o = await this.d.store.getOrder(id);
    if (!o) throw new ProductionError('NOT_FOUND', 'Nie znaleziono zlecenia produkcyjnego.');
    return o;
  }

  // --- BOM ---

  /** BOM idempotentny po `ref`; inne dane pod tym samym kodem = CONFLICT. Komponenty unikalne, 1-50 pozycji. */
  async createBom(actor: Actor, input: { ref: string; productRef: string; lines: BomLine[] }): Promise<{ bom: Bom; created: boolean }> {
    if (!REF.test(input.ref) || !REF.test(input.productRef)) throw new ProductionError('INVALID', 'Niepoprawny kod BOM lub wyrobu.');
    if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > MAX_BOM_LINES) throw new ProductionError('INVALID', `BOM: 1-${MAX_BOM_LINES} pozycji.`);
    const seen = new Set<string>();
    for (const l of input.lines) {
      if (!REF.test(l.componentRef) || !qtyOk(l.qty, 1, MAX_COMPONENT_QTY)) throw new ProductionError('INVALID', 'Niepoprawna pozycja BOM (kod komponentu, ilosc 1-100000).');
      if (seen.has(l.componentRef)) throw new ProductionError('INVALID', 'Komponent wystepuje w BOM wiecej niz raz.');
      seen.add(l.componentRef);
    }
    const lines = [...input.lines].map((l) => ({ componentRef: l.componentRef, qty: l.qty })).sort((a, b) => a.componentRef.localeCompare(b.componentRef));
    const res = await this.d.store.insertBom({ id: this.id(), ref: input.ref, productRef: input.productRef, lines, createdAt: this.nowIso() });
    if (!res.created) {
      const same = res.bom.productRef === input.productRef && JSON.stringify(res.bom.lines) === JSON.stringify(lines);
      if (!same) throw new ProductionError('CONFLICT', 'BOM o tym kodzie istnieje z innymi danymi.');
      return res;
    }
    await this.audit(actor, 'production.bom.created', { subject_id: res.bom.id });
    return res;
  }

  // --- zlecenia i plan ---

  async createOrder(actor: Actor, input: { ref: string; bomId: string; qty: number }): Promise<{ order: ProdOrder; created: boolean }> {
    if (!REF.test(input.ref)) throw new ProductionError('INVALID', 'Niepoprawny kod zlecenia.');
    if (!qtyOk(input.qty, 1, MAX_QTY)) throw new ProductionError('INVALID', 'Ilosc: liczba calkowita 1-1000000.');
    if (!(await this.d.store.getBom(input.bomId))) throw new ProductionError('NOT_FOUND', 'Nie znaleziono BOM.');
    const res = await this.d.store.insertOrder({
      id: this.id(),
      ref: input.ref,
      bomId: input.bomId,
      qty: input.qty,
      plannedStart: null,
      plannedEnd: null,
      status: 'draft',
      releasedBy: null,
      closedBy: null,
      dispatchRef: null,
      producedQty: null,
      scrapQty: null,
      createdAt: this.nowIso(),
    });
    if (!res.created) {
      if (res.order.bomId !== input.bomId || res.order.qty !== input.qty) throw new ProductionError('CONFLICT', 'Zlecenie o tym kodzie istnieje z innymi danymi.');
      return res;
    }
    await this.audit(actor, 'production.order.created', { subject_id: res.order.id });
    return res;
  }

  /** Plan: terminy start/koniec (koniec nie wczesniej niz start, start nie w przeszlosci); mozna zmieniac do momentu propozycji uruchomienia. */
  async planOrder(actor: Actor, orderId: string, start: string, end: string): Promise<ProdOrder> {
    if (!validDate(start) || !validDate(end)) throw new ProductionError('INVALID', 'Daty w formacie RRRR-MM-DD.');
    if (end < start) throw new ProductionError('INVALID', 'Koniec planu przed poczatkiem.');
    if (start < this.nowIso().slice(0, 10)) throw new ProductionError('INVALID', 'Start planu w przeszlosci.');
    const o = await this.mustOrder(orderId);
    if (o.status !== 'draft' && o.status !== 'planned') throw new ProductionError('CONFLICT', `Zlecenie w statusie ${o.status} nie moze byc planowane.`);
    const next = await this.d.store.updateOrder(orderId, o.status, { status: 'planned', plannedStart: start, plannedEnd: end });
    if (!next) throw new ProductionError('CONFLICT', 'Zlecenie zmienilo status.');
    await this.audit(actor, 'production.order.planned', { subject_id: orderId });
    return next;
  }

  /** Plan produkcji w oknie dat: zlecenia zaplanowane/uruchomione nachodzace na okno, po dacie startu. */
  async schedule(from: string, to: string): Promise<ProdOrder[]> {
    if (!validDate(from) || !validDate(to) || to < from) throw new ProductionError('INVALID', 'Niepoprawne okno dat.');
    return (await this.d.store.listOrders())
      .filter((o) => (o.status === 'planned' || o.status === 'release_proposed' || o.status === 'released') && o.plannedStart !== null && o.plannedEnd !== null && o.plannedStart <= to && o.plannedEnd >= from)
      .sort((a, b) => (a.plannedStart ?? '').localeCompare(b.plannedStart ?? '') || a.ref.localeCompare(b.ref));
  }

  // --- uruchomienie ---

  /** Propozycja uruchomienia (intent + inbox). Powtorka nie dubluje propozycji. */
  async proposeRelease(actor: Actor, orderId: string): Promise<{ order: ProdOrder; intentId: string | null }> {
    const o = await this.mustOrder(orderId);
    if (o.status === 'release_proposed') return { order: o, intentId: null };
    if (o.status !== 'planned') throw new ProductionError('CONFLICT', 'Do propozycji uruchomienia zlecenie musi byc zaplanowane.');
    const next = await this.d.store.updateOrder(orderId, 'planned', { status: 'release_proposed' });
    if (!next) throw new ProductionError('CONFLICT', 'Zlecenie zmienilo status.');
    const intentId = this.id();
    await this.d.inbox.enqueue({
      intentId,
      agentId: actor.kind === 'agent' ? actor.id : PRODUCTION_AGENT_ID,
      type: PRODUCTION_RELEASE_INTENT,
      requiresContentPreview: true,
      payload: { order_id: orderId, order_ref: o.ref, planned_start: o.plannedStart, planned_end: o.plannedEnd },
      taint: 'internal',
    });
    await this.audit(actor, 'production.order.release_proposed', { subject_id: orderId, intent_id: intentId });
    return { order: next, intentId };
  }

  /** Uruchomienie: tylko czlowiek. Port MES idempotentny; porazka portu zostawia status `release_proposed` do ponowienia. */
  async releaseOrder(actor: Actor, orderId: string): Promise<ProdOrder> {
    this.human(actor, 'Uruchomienie zlecenia produkcyjnego');
    const o = await this.mustOrder(orderId);
    if (o.status === 'released') return o;
    if (o.status !== 'release_proposed') throw new ProductionError('CONFLICT', 'Zlecenie nie czeka na uruchomienie.');
    let receipt;
    try {
      receipt = await this.d.execution.startOrder({ orderRef: o.ref, idempotencyKey: startKey(o.id, o.ref) });
    } catch {
      throw new ProductionError('DISPATCH_FAILED', 'Nie udalo sie uruchomic zlecenia; ponow (uruchomienie jest idempotentne).');
    }
    const next = await this.d.store.updateOrder(orderId, 'release_proposed', { status: 'released', releasedBy: actor.id, dispatchRef: receipt.dispatchRef });
    if (!next) throw new ProductionError('CONFLICT', 'Zlecenie zmienilo status.');
    await this.audit(actor, 'production.order.released', { subject_id: orderId, dispatch_ref: receipt.dispatchRef });
    return next;
  }

  // --- wynik i zamkniecie ---

  /** Meldunek wykonania (ilosc dobra i braki); dozwolony dla agenta, nadpisywalny do zamkniecia. */
  async reportOutput(actor: Actor, orderId: string, producedQty: number, scrapQty: number): Promise<ProdOrder> {
    if (!qtyOk(producedQty, 0, MAX_QTY) || !qtyOk(scrapQty, 0, MAX_QTY)) throw new ProductionError('INVALID', 'Ilosci: liczby calkowite 0-1000000.');
    if (producedQty + scrapQty < 1) throw new ProductionError('INVALID', 'Meldunek bez wykonania.');
    const o = await this.mustOrder(orderId);
    if (o.status !== 'released') throw new ProductionError('CONFLICT', 'Meldunek tylko dla uruchomionego zlecenia.');
    const next = await this.d.store.updateOrder(orderId, 'released', { producedQty, scrapQty });
    if (!next) throw new ProductionError('CONFLICT', 'Zlecenie zmienilo status.');
    await this.audit(actor, 'production.order.output_reported', { subject_id: orderId });
    return next;
  }

  /** Propozycja zamkniecia (inbox); wymaga meldunku wykonania. */
  async proposeClose(actor: Actor, orderId: string): Promise<{ intentId: string }> {
    const o = await this.mustOrder(orderId);
    if (o.status !== 'released' || o.producedQty === null) throw new ProductionError('CONFLICT', 'Zamkniecie wymaga uruchomionego zlecenia z meldunkiem wykonania.');
    const intentId = this.id();
    await this.d.inbox.enqueue({
      intentId,
      agentId: actor.kind === 'agent' ? actor.id : PRODUCTION_AGENT_ID,
      type: PRODUCTION_CLOSE_INTENT,
      requiresContentPreview: true,
      payload: { order_id: orderId, order_ref: o.ref, produced_qty: o.producedQty, scrap_qty: o.scrapQty, planned_qty: o.qty },
      taint: 'internal',
    });
    await this.audit(actor, 'production.order.close_proposed', { subject_id: orderId, intent_id: intentId });
    return { intentId };
  }

  /** Rozliczenie = zuzycie komponentow: ilosc w BOM x (dobre + braki). Odchylenie = (dobre + braki) - plan. */
  async settlementPreview(orderId: string): Promise<{ lines: Settlement[]; varianceQty: number }> {
    const o = await this.mustOrder(orderId);
    if (o.producedQty === null) throw new ProductionError('CONFLICT', 'Brak meldunku wykonania.');
    const bom = await this.d.store.getBom(o.bomId);
    if (!bom) throw new ProductionError('NOT_FOUND', 'Nie znaleziono BOM.');
    const made = o.producedQty + (o.scrapQty ?? 0);
    return { lines: bom.lines.map((l) => ({ orderId, componentRef: l.componentRef, consumedQty: l.qty * made })), varianceQty: made - o.qty };
  }

  /** Zamkniecie i rozliczenie: tylko czlowiek; powtorka na zamknietym zlecenie zwraca je bez zmian. */
  async closeOrder(actor: Actor, orderId: string): Promise<{ order: ProdOrder; settlement: Settlement[]; varianceQty: number }> {
    this.human(actor, 'Zamkniecie zlecenia produkcyjnego');
    const o = await this.mustOrder(orderId);
    if (o.status === 'closed') {
      const prev = await this.settlementPreview(orderId);
      return { order: o, settlement: await this.d.store.listSettlements(orderId), varianceQty: prev.varianceQty };
    }
    if (o.status !== 'released') throw new ProductionError('CONFLICT', 'Zamknac mozna tylko uruchomione zlecenie.');
    if (o.producedQty === null) throw new ProductionError('CONFLICT', 'Zamkniecie wymaga meldunku wykonania.');
    const prev = await this.settlementPreview(orderId);
    const next = await this.d.store.updateOrder(orderId, 'released', { status: 'closed', closedBy: actor.id });
    if (!next) throw new ProductionError('CONFLICT', 'Zlecenie zmienilo status.');
    await this.d.store.insertSettlements(prev.lines, this.nowIso());
    await this.audit(actor, 'production.order.closed', { subject_id: orderId, variance_qty: prev.varianceQty });
    return { order: next, settlement: prev.lines, varianceQty: prev.varianceQty };
  }
}
