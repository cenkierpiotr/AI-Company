import { createHash, randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { CrmLookup, KsefInvoicePort, ReceivablesPort } from './ports.js';
import type { SalesInvoicingStore } from './store.js';
import {
  INVOICE_AGENT_ID,
  INVOICE_CORRECTION_INTENT,
  INVOICE_ISSUE_INTENT,
  VAT_PERCENTS,
  type Dispatch,
  type Invoice,
  type InvoiceKind,
  type InvoiceLine,
  type KsefMode,
} from './types.js';

export type SalesInvoicingErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT' | 'UPSTREAM';
export class SalesInvoicingError extends Error {
  constructor(
    readonly code: SalesInvoicingErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'SalesInvoicingError';
  }
}

export interface InvoicingActor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export interface SalesInvoicingDeps {
  clock: Clock;
  store: SalesInvoicingStore;
  inbox: InboxSink;
  audit: AuditSink;
  /** Sprawdzenie nabywcy w CRM; brak = bez sprawdzenia (wire w core wstrzykuje adapter CRM). */
  crm?: CrmLookup;
  /** Rejestracja naleznosci w windykacji; brak = bez rejestracji. */
  receivables?: ReceivablesPort;
  /** KSeF tylko sandbox. Brak portu przy trybie sandbox = CONFLICT. */
  ksef?: KsefInvoicePort;
  /** 'draft' (domyslnie): tylko przygotowanie paczki, nic nie wychodzi. 'sandbox': wysylka do srodowiska testowego. */
  ksefMode?: KsefMode;
  newId?: () => string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_LINES = 200;
const MAX_AMOUNT = 1_000_000_000_000;

const validDate = (d: string): boolean => DATE_RE.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Sumy faktury z pozycji: VAT liczony na pozycji, zaokraglenie do calkowitej jednostki. */
export function computeTotals(lines: readonly InvoiceLine[]): { netMinor: number; vatMinor: number; grossMinor: number } {
  let net = 0;
  let vat = 0;
  for (const l of lines) {
    const n = l.quantity * l.unitNetMinor;
    net += n;
    vat += Math.round((n * l.vatPercent) / 100);
  }
  return { netMinor: net, vatMinor: vat, grossMinor: net + vat };
}

const sameLines = (a: readonly InvoiceLine[], b: readonly InvoiceLine[]): boolean =>
  a.length === b.length && a.every((x, i) => x.description === b[i]?.description && x.quantity === b[i]?.quantity && x.unitNetMinor === b[i]?.unitNetMinor && x.vatPercent === b[i]?.vatPercent);

/** Sprzedaz fakturowana: szkic (agent lub czlowiek) -> zatwierdzenie czlowieka (inna osoba niz autor) -> numer, naleznosc, KSeF sandbox/draft. */
export class SalesInvoicingService {
  private readonly id: () => string;
  private readonly ksefMode: KsefMode;
  constructor(private readonly d: SalesInvoicingDeps) {
    this.id = d.newId ?? randomUUID;
    this.ksefMode = d.ksefMode === 'sandbox' ? 'sandbox' : 'draft';
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }

  private async audit(actor: InvoicingActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }

  private requireHuman(actor: InvoicingActor, what: string): void {
    if (actor.kind !== 'human') throw new SalesInvoicingError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }

  private validateLines(lines: readonly InvoiceLine[], allowZero: boolean): InvoiceLine[] {
    if (lines.length < 1 || lines.length > MAX_LINES) throw new SalesInvoicingError('INVALID', `Faktura wymaga 1-${MAX_LINES} pozycji.`);
    const out = lines.map((l) => {
      const description = l.description.trim();
      if (description.length < 1 || description.length > 300) throw new SalesInvoicingError('INVALID', 'Opis pozycji: 1-300 znakow.');
      if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > 1_000_000) throw new SalesInvoicingError('INVALID', 'Ilosc: liczba calkowita >= 1.');
      if (!Number.isSafeInteger(l.unitNetMinor) || l.unitNetMinor < 0 || l.unitNetMinor > MAX_AMOUNT) throw new SalesInvoicingError('INVALID', 'Kwota pozycji: calkowita nieujemna.');
      if (!VAT_PERCENTS.includes(l.vatPercent)) throw new SalesInvoicingError('INVALID', 'Niedozwolona stawka VAT.');
      return { description, quantity: l.quantity, unitNetMinor: l.unitNetMinor, vatPercent: l.vatPercent };
    });
    const t = computeTotals(out);
    if (!Number.isSafeInteger(t.grossMinor) || t.grossMinor > MAX_AMOUNT) throw new SalesInvoicingError('INVALID', 'Suma faktury poza zakresem.');
    if (!allowZero && t.grossMinor === 0) throw new SalesInvoicingError('INVALID', 'Faktura o zerowej wartosci.');
    return out;
  }

  private validateDates(issueDate: string, dueDate: string): void {
    if (!validDate(issueDate) || !validDate(dueDate) || dueDate < issueDate) throw new SalesInvoicingError('INVALID', 'Zle daty faktury (wystawienie, termin platnosci).');
  }

  private async enqueue(inv: Invoice, actor: InvoicingActor): Promise<string> {
    const intentId = this.id();
    await this.d.inbox.enqueue({
      intentId,
      agentId: actor.kind === 'agent' ? actor.id : INVOICE_AGENT_ID,
      type: inv.kind === 'invoice' ? INVOICE_ISSUE_INTENT : INVOICE_CORRECTION_INTENT,
      requiresContentPreview: true,
      payload: { invoice_id: inv.id, kind: inv.kind, buyer_ref: inv.buyerRef, gross_minor: inv.grossMinor },
      taint: 'internal',
    });
    return intentId;
  }

  /** Szkic faktury. Ten sam idempotencyKey (albo to samo zamowienie) zwraca istniejacy szkic zamiast duplikatu. Nic nie wychodzi na zewnatrz. */
  async draftInvoice(
    input: { buyerRef: string; dealRef?: string; orderRef?: string; lines: InvoiceLine[]; issueDate: string; dueDate: string; idempotencyKey: string },
    actor: InvoicingActor,
  ): Promise<{ invoice: Invoice; created: boolean; intentId: string | null }> {
    if (!input.buyerRef) throw new SalesInvoicingError('INVALID', 'Brak nabywcy.');
    if (input.idempotencyKey.length < 1 || input.idempotencyKey.length > 200) throw new SalesInvoicingError('INVALID', 'Brak klucza idempotencji.');
    const lines = this.validateLines(input.lines, false);
    this.validateDates(input.issueDate, input.dueDate);
    if (this.d.crm && !(await this.d.crm.companyExists(input.buyerRef))) throw new SalesInvoicingError('NOT_FOUND', 'Nabywca nieznany w CRM.');
    const t = computeTotals(lines);
    const res = await this.d.store.insertInvoice({
      id: this.id(),
      kind: 'invoice',
      number: null,
      buyerRef: input.buyerRef,
      dealRef: input.dealRef ?? null,
      orderRef: input.orderRef ?? null,
      correctsId: null,
      status: 'draft',
      idempotencyKey: input.idempotencyKey,
      lines,
      ...t,
      deltaMinor: null,
      issueDate: input.issueDate,
      dueDate: input.dueDate,
      createdBy: actor.id,
      approvedBy: null,
      approvedAt: null,
      createdAt: this.nowIso(),
    });
    if (!res.created) return { ...res, intentId: null };
    const intentId = await this.enqueue(res.invoice, actor);
    await this.audit(actor, 'sales_invoicing.invoice.drafted', { invoice_id: res.invoice.id, intent_id: intentId });
    return { ...res, intentId };
  }

  /** Szkic korekty zatwierdzonej faktury: podajemy pozycje PO korekcie; roznica brutto liczona automatycznie. */
  async draftCorrection(
    input: { correctsId: string; lines: InvoiceLine[]; issueDate: string; dueDate: string; idempotencyKey: string },
    actor: InvoicingActor,
  ): Promise<{ invoice: Invoice; created: boolean; intentId: string | null }> {
    const orig = await this.d.store.getInvoice(input.correctsId);
    if (!orig) throw new SalesInvoicingError('NOT_FOUND', 'Nie znaleziono faktury pierwotnej.');
    if (orig.kind !== 'invoice') throw new SalesInvoicingError('CONFLICT', 'Korekta korekty jest niedozwolona; koryguj fakture pierwotna.');
    if (orig.status !== 'approved') throw new SalesInvoicingError('CONFLICT', 'Korygowac mozna tylko zatwierdzona fakture.');
    if (input.idempotencyKey.length < 1 || input.idempotencyKey.length > 200) throw new SalesInvoicingError('INVALID', 'Brak klucza idempotencji.');
    const lines = this.validateLines(input.lines, true);
    this.validateDates(input.issueDate, input.dueDate);
    if (sameLines(lines, orig.lines)) throw new SalesInvoicingError('INVALID', 'Korekta bez zmian wzgledem faktury pierwotnej.');
    const t = computeTotals(lines);
    const prior = (await this.d.store.listCorrections(orig.id)).filter((c) => c.status === 'approved');
    const base = prior.reduce((acc, c) => acc + (c.deltaMinor ?? 0), orig.grossMinor);
    const res = await this.d.store.insertInvoice({
      id: this.id(),
      kind: 'correction',
      number: null,
      buyerRef: orig.buyerRef,
      dealRef: orig.dealRef,
      orderRef: null,
      correctsId: orig.id,
      status: 'draft',
      idempotencyKey: input.idempotencyKey,
      lines,
      ...t,
      deltaMinor: t.grossMinor - base,
      issueDate: input.issueDate,
      dueDate: input.dueDate,
      createdBy: actor.id,
      approvedBy: null,
      approvedAt: null,
      createdAt: this.nowIso(),
    });
    if (!res.created) return { ...res, intentId: null };
    const intentId = await this.enqueue(res.invoice, actor);
    await this.audit(actor, 'sales_invoicing.correction.drafted', { invoice_id: res.invoice.id, corrects_id: orig.id, intent_id: intentId });
    return { ...res, intentId };
  }

  /** Zatwierdzenie: tylko czlowiek inny niz autor szkicu. Nadaje numer; faktura sprzedazowa rejestruje naleznosc w windykacji. */
  async approve(invoiceId: string, actor: InvoicingActor): Promise<{ invoice: Invoice; receivableId: string | null }> {
    this.requireHuman(actor, 'Zatwierdzenie faktury');
    const inv = await this.d.store.getInvoice(invoiceId);
    if (!inv) throw new SalesInvoicingError('NOT_FOUND', 'Nie znaleziono faktury.');
    if (inv.status !== 'draft') throw new SalesInvoicingError('CONFLICT', 'Faktura nie jest szkicem.');
    if (inv.createdBy === actor.id) throw new SalesInvoicingError('FORBIDDEN', 'Autor szkicu nie moze go zatwierdzic (zasada dwoch osob).');
    const now = this.d.clock.now();
    const no = await this.d.store.nextNumber(inv.kind, now.getUTCFullYear());
    const number = `${inv.kind === 'invoice' ? 'FV' : 'KOR'}/${now.getUTCFullYear()}/${String(no).padStart(4, '0')}`;
    const next = await this.d.store.approveInvoice(inv.id, number, actor.id, now.toISOString());
    if (!next) throw new SalesInvoicingError('CONFLICT', 'Faktura zostala juz rozpatrzona.');
    await this.audit(actor, 'sales_invoicing.approved', { invoice_id: next.id, kind: next.kind, number });
    const receivableId = await this.syncReceivable(next.id, actor);
    return { invoice: next, receivableId };
  }

  /** Rejestracja naleznosci w windykacji (idempotentna). Dotyczy tylko faktur sprzedazowych; korekta zmienia saldo recznie (decyzja czlowieka w windykacji). */
  async syncReceivable(invoiceId: string, actor: InvoicingActor): Promise<string | null> {
    const inv = await this.d.store.getInvoice(invoiceId);
    if (!inv || inv.status !== 'approved' || inv.kind !== 'invoice' || inv.number === null) return null;
    const existing = await this.d.store.getReceivableLink(inv.id);
    if (existing) return existing.receivableId;
    if (!this.d.receivables) return null;
    const r = await this.d.receivables.register({ debtorRef: inv.buyerRef, invoiceNumber: inv.number, amountMinor: inv.grossMinor, dueDate: inv.dueDate });
    const { link } = await this.d.store.insertReceivableLink({ invoiceId: inv.id, receivableId: r.receivableId, createdAt: this.nowIso() });
    await this.audit(actor, 'sales_invoicing.receivable.registered', { invoice_id: inv.id });
    return link.receivableId;
  }

  /** Anulowanie szkicu (tylko czlowiek). Zatwierdzonej faktury nie anulujemy: robimy korekte. */
  async cancelDraft(invoiceId: string, actor: InvoicingActor): Promise<Invoice> {
    this.requireHuman(actor, 'Anulowanie szkicu');
    const next = await this.d.store.cancelInvoice(invoiceId);
    if (!next) {
      const cur = await this.d.store.getInvoice(invoiceId);
      throw cur ? new SalesInvoicingError('CONFLICT', 'Anulowac mozna tylko szkic; zatwierdzona faktura wymaga korekty.') : new SalesInvoicingError('NOT_FOUND', 'Nie znaleziono faktury.');
    }
    await this.audit(actor, 'sales_invoicing.cancelled', { invoice_id: invoiceId });
    return next;
  }

  /** Paczka KSeF dla zatwierdzonej faktury. Tryb draft: tylko przygotowanie. Tryb sandbox: wysylka do srodowiska testowego. Produkcji brak. Tylko czlowiek. */
  async dispatchToKsef(invoiceId: string, actor: InvoicingActor): Promise<{ dispatch: Dispatch; created: boolean }> {
    this.requireHuman(actor, 'Wysylka do KSeF');
    const inv = await this.d.store.getInvoice(invoiceId);
    if (!inv) throw new SalesInvoicingError('NOT_FOUND', 'Nie znaleziono faktury.');
    if (inv.status !== 'approved' || inv.number === null || inv.approvedBy === null) throw new SalesInvoicingError('CONFLICT', 'Wysylka wymaga zatwierdzonej faktury.');
    const existing = await this.d.store.getDispatch(inv.id);
    if (existing) return { dispatch: existing, created: false };
    const xml = this.buildXml(inv);
    const payloadSha256 = createHash('sha256').update(xml).digest('hex');
    let ksefRef: string | null = null;
    let status: Dispatch['status'] = 'prepared';
    if (this.ksefMode === 'sandbox') {
      if (!this.d.ksef) throw new SalesInvoicingError('CONFLICT', 'Brak konektora KSeF sandbox.');
      let corrects: string | undefined;
      if (inv.kind === 'correction' && inv.correctsId !== null) {
        const od = await this.d.store.getDispatch(inv.correctsId);
        if (!od || od.status !== 'submitted') throw new SalesInvoicingError('CONFLICT', 'Najpierw wyslij fakture pierwotna.');
        corrects = inv.correctsId;
      }
      try {
        const r = await this.d.ksef.submitSandbox(corrects === undefined ? { invoiceRef: inv.id, xml, approvedBy: inv.approvedBy } : { invoiceRef: inv.id, xml, approvedBy: inv.approvedBy, corrects });
        ksefRef = r.ksefRef;
        status = 'submitted';
      } catch (e) {
        await this.audit(actor, 'sales_invoicing.ksef.failed', { invoice_id: inv.id });
        throw new SalesInvoicingError('UPSTREAM', `KSeF sandbox: ${e instanceof Error ? e.message : 'blad'}`);
      }
    }
    const res = await this.d.store.insertDispatch({ invoiceId: inv.id, mode: this.ksefMode, status, ksefRef, payloadSha256, dispatchedBy: actor.id, createdAt: this.nowIso() });
    if (res.created) await this.audit(actor, 'sales_invoicing.ksef.dispatched', { invoice_id: inv.id, mode: this.ksefMode, status });
    return res;
  }

  async get(invoiceId: string): Promise<Invoice | undefined> {
    return this.d.store.getInvoice(invoiceId);
  }

  private buildXml(inv: Invoice): string {
    const kind: InvoiceKind = inv.kind;
    const rows = inv.lines
      .map((l, i) => `<Wiersz nr="${i + 1}"><Opis>${esc(l.description)}</Opis><Ilosc>${l.quantity}</Ilosc><Netto>${l.unitNetMinor}</Netto><Vat>${l.vatPercent}</Vat></Wiersz>`)
      .join('');
    return `<Faktura rodzaj="${kind}"><Numer>${esc(inv.number ?? '')}</Numer><Nabywca>${esc(inv.buyerRef)}</Nabywca><Wystawiono>${inv.issueDate}</Wystawiono><Termin>${inv.dueDate}</Termin>${rows}<Brutto>${inv.grossMinor}</Brutto></Faktura>`;
  }
}
