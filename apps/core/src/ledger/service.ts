import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { BankStatementPort, P2pInvoiceFact, SalesInvoiceFact } from './ports.js';
import type { LedgerStore } from './store.js';
import {
  ACCOUNT_KINDS,
  DEFAULT_ACCOUNTS,
  LEDGER_AGENT_ID,
  LEDGER_CLOSE_INTENT,
  LEDGER_POST_INTENT,
  SEED_CHART,
  type Account,
  type AccountKind,
  type ActorKind,
  type BankLine,
  type CloseRequest,
  type Entry,
  type Line,
  type LedgerAccounts,
  type OpenItem,
  type Period,
  type Side,
  type TrialRow,
} from './types.js';
import { refHash } from '../audit/meta.js';

export type LedgerErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class LedgerError extends Error {
  constructor(
    readonly code: LedgerErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'LedgerError';
  }
}

export interface LedgerActor {
  kind: ActorKind;
  id: string;
}

export interface LedgerServiceDeps {
  clock: Clock;
  store: LedgerStore;
  inbox: InboxSink;
  audit: AuditSink;
  bank?: BankStatementPort;
  accounts?: LedgerAccounts;
  newId?: () => string;
}

export interface LineInput {
  accountCode: string;
  side: Side;
  amountMinor: number;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const REF_RE = /^[A-Za-z0-9_:/.-]{1,80}$/;
const CODE_RE = /^[0-9]{3,10}$/;
const LONG_DIGITS = /\d{16,}/;

/** Ksiega glowna. Wszystko co tworzy agent to szkic; ksiegowanie, storno i zamkniecie okresu tylko czlowiek. Korekta zaksiegowanego zapisu wylacznie storno. */
export class LedgerService {
  private readonly id: () => string;
  private readonly acc: LedgerAccounts;
  constructor(private readonly d: LedgerServiceDeps) {
    this.id = d.newId ?? randomUUID;
    this.acc = d.accounts ?? DEFAULT_ACCOUNTS;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }
  private async audit(actor: LedgerActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }
  private requireHuman(actor: LedgerActor, what: string): void {
    if (actor.kind !== 'human') throw new LedgerError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }
  private checkDate(d: string): void {
    if (!DATE_RE.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) throw new LedgerError('INVALID', 'Zla data.');
  }
  private positive(n: number, what: string): void {
    if (!Number.isSafeInteger(n) || n <= 0) throw new LedgerError('INVALID', `${what}: wymagana dodatnia liczba calkowita.`);
  }

  // ---- plan kont i okresy ----

  async addAccount(input: { code: string; name: string; kind: AccountKind }, actor: LedgerActor): Promise<{ account: Account; created: boolean }> {
    this.requireHuman(actor, 'Zmiana planu kont');
    const name = input.name.trim();
    if (!CODE_RE.test(input.code)) throw new LedgerError('INVALID', 'Kod konta: 3-10 cyfr.');
    if (name.length < 1 || name.length > 120) throw new LedgerError('INVALID', 'Nazwa konta: 1-120 znakow.');
    if (!ACCOUNT_KINDS.includes(input.kind)) throw new LedgerError('INVALID', 'Zly rodzaj konta.');
    const res = await this.d.store.insertAccount({ code: input.code, name, kind: input.kind, active: true, createdAt: this.nowIso() });
    if (!res.created && res.account.kind !== input.kind) throw new LedgerError('CONFLICT', 'Konto o tym kodzie ma inny rodzaj.');
    if (res.created) await this.audit(actor, 'ledger.account.added', { code: input.code });
    return res;
  }

  /** Zasiew przykladowego planu kont (idempotentny). */
  async seedChart(actor: LedgerActor): Promise<number> {
    let n = 0;
    for (const a of SEED_CHART) if ((await this.addAccount(a, actor)).created) n += 1;
    return n;
  }

  async openPeriod(period: string, actor: LedgerActor): Promise<{ period: Period; created: boolean }> {
    if (actor.kind === 'agent') throw new LedgerError('FORBIDDEN', 'Otwarcie okresu: agent nie moze.');
    if (!PERIOD_RE.test(period)) throw new LedgerError('INVALID', 'Okres: RRRR-MM.');
    const res = await this.d.store.insertPeriod(period);
    if (res.created) await this.audit(actor, 'ledger.period.opened', { period });
    return res;
  }

  // ---- zapisy ----

  private async validateLines(lines: LineInput[]): Promise<Line[]> {
    if (lines.length < 2) throw new LedgerError('INVALID', 'Zapis wymaga co najmniej dwoch pozycji.');
    let debit = 0;
    let credit = 0;
    const out: Line[] = [];
    let no = 0;
    for (const l of lines) {
      this.positive(l.amountMinor, 'Kwota pozycji');
      if (l.side !== 'debit' && l.side !== 'credit') throw new LedgerError('INVALID', 'Zla strona pozycji.');
      const a = await this.d.store.getAccount(l.accountCode);
      if (!a || !a.active) throw new LedgerError('INVALID', 'Nieznane lub nieaktywne konto.');
      if (l.side === 'debit') debit += l.amountMinor;
      else credit += l.amountMinor;
      no += 1;
      out.push({ lineNo: no, accountCode: l.accountCode, side: l.side, amountMinor: l.amountMinor });
    }
    if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit)) throw new LedgerError('INVALID', 'Przekroczony zakres sum.');
    if (debit !== credit) throw new LedgerError('INVALID', 'Zapis niezbilansowany: suma debetow rozni sie od sumy kredytow.');
    return out;
  }

  private async requireOpenPeriod(period: string): Promise<void> {
    const p = await this.d.store.getPeriod(period);
    if (!p) throw new LedgerError('CONFLICT', 'Okres nie zostal otwarty.');
    if (p.status !== 'open') throw new LedgerError('CONFLICT', 'Okres zamkniety: korekty tylko storno w otwartym okresie.');
  }

  private async buildDraft(
    base: { bookedOn: string; description: string; sourceKind: Entry['sourceKind']; sourceRef: string; lines: LineInput[]; reversesEntryId?: string; openItemId?: string; openItemEffect?: Entry['openItemEffect']; settleMinor?: number },
    actor: LedgerActor,
  ): Promise<{ entry: Entry; created: boolean }> {
    this.checkDate(base.bookedOn);
    const description = base.description.trim();
    if (description.length < 1 || description.length > 200) throw new LedgerError('INVALID', 'Opis: 1-200 znakow.');
    if (LONG_DIGITS.test(description)) throw new LedgerError('INVALID', 'Opis nie moze zawierac numerow rachunkow ani danych osobowych.');
    if (!REF_RE.test(base.sourceRef)) throw new LedgerError('INVALID', 'Zla referencja zrodla.');
    const existing = await this.d.store.getEntryBySource(base.sourceKind, base.sourceRef);
    if (existing) return { entry: existing, created: false };
    const lines = await this.validateLines(base.lines);
    const period = base.bookedOn.slice(0, 7);
    await this.requireOpenPeriod(period);
    const res = await this.d.store.insertEntry({
      id: this.id(),
      period,
      bookedOn: base.bookedOn,
      description,
      sourceKind: base.sourceKind,
      sourceRef: base.sourceRef,
      status: 'draft',
      reversesEntryId: base.reversesEntryId ?? null,
      openItemId: base.openItemId ?? null,
      openItemEffect: base.openItemEffect ?? null,
      settleMinor: base.settleMinor ?? null,
      createdBy: actor.id,
      createdByKind: actor.kind,
      createdAt: this.nowIso(),
      postedBy: null,
      postedAt: null,
      lines,
    });
    if (res.created) await this.audit(actor, 'ledger.entry.drafted', { entry_id: res.entry.id, source_kind: base.sourceKind });
    return res;
  }

  /** Reczny szkic zapisu (czlowiek lub agent). Zawsze draft; zaksiegowac moze tylko czlowiek. */
  async createEntry(input: { bookedOn: string; description: string; sourceRef: string; lines: LineInput[] }, actor: LedgerActor): Promise<{ entry: Entry; created: boolean }> {
    return this.buildDraft({ ...input, sourceKind: 'manual' }, actor);
  }

  private async queuePost(entry: Entry, actor: LedgerActor): Promise<void> {
    await this.d.inbox.enqueue({
      intentId: `ledger-post:${entry.id}`,
      agentId: actor.kind === 'agent' ? actor.id : LEDGER_AGENT_ID,
      type: LEDGER_POST_INTENT,
      requiresContentPreview: true,
      payload: { entry_id: entry.id, source_kind: entry.sourceKind, period: entry.period },
      taint: 'internal',
    });
  }

  /** Ksiegowanie: tylko czlowiek, cztery oczy (nie autor szkicu), okres otwarty, zapis zbilansowany. Idempotentne. */
  async postEntry(entryId: string, actor: LedgerActor): Promise<{ entry: Entry; posted: boolean }> {
    this.requireHuman(actor, 'Ksiegowanie zapisu');
    const e = await this.d.store.getEntry(entryId);
    if (!e) throw new LedgerError('NOT_FOUND', 'Nie znaleziono zapisu.');
    if (e.status === 'posted') return { entry: e, posted: false };
    if (e.createdByKind === 'human' && e.createdBy === actor.id) throw new LedgerError('FORBIDDEN', 'Cztery oczy: zapisu nie ksieguje jego autor.');
    await this.requireOpenPeriod(e.period);
    const sum = e.lines.reduce((s, l) => s + (l.side === 'debit' ? l.amountMinor : -l.amountMinor), 0);
    if (e.lines.length < 2 || sum !== 0) throw new LedgerError('INVALID', 'Zapis niezbilansowany.');
    let item: OpenItem | undefined;
    if (e.openItemId && e.openItemEffect) {
      item = await this.d.store.getOpenItem(e.openItemId);
      if (!item) throw new LedgerError('NOT_FOUND', 'Brak pozycji rozrachunkowej.');
      if (e.openItemEffect === 'activate' && item.status !== 'pending') throw new LedgerError('CONFLICT', 'Rozrachunek juz aktywny.');
      if (e.openItemEffect === 'settle' && (item.status !== 'open' || (e.settleMinor ?? 0) > item.openMinor)) throw new LedgerError('CONFLICT', 'Rozliczenie przekracza saldo rozrachunku.');
    }
    const next = await this.d.store.markPosted(e.id, actor.id, this.nowIso());
    if (!next) throw new LedgerError('CONFLICT', 'Zapis juz zaksiegowany.');
    if (item && e.openItemEffect === 'activate') await this.d.store.updateOpenItem(item.id, { openMinor: item.openMinor, status: 'open' });
    if (item && e.openItemEffect === 'settle') {
      const left = item.openMinor - (e.settleMinor ?? 0);
      await this.d.store.updateOpenItem(item.id, { openMinor: left, status: left === 0 ? 'settled' : 'open' });
    }
    await this.audit(actor, 'ledger.entry.posted', { entry_id: e.id });
    return { entry: next, posted: true };
  }

  /** Storno: nowy szkic z odwroconymi stronami (jedyna forma korekty). Jeden storno na zapis; storno storna zabronione. */
  async reverseEntry(entryId: string, bookedOn: string, actor: LedgerActor): Promise<{ entry: Entry; created: boolean }> {
    this.requireHuman(actor, 'Storno zapisu');
    const e = await this.d.store.getEntry(entryId);
    if (!e) throw new LedgerError('NOT_FOUND', 'Nie znaleziono zapisu.');
    if (e.status !== 'posted') throw new LedgerError('CONFLICT', 'Storno dotyczy tylko zaksiegowanego zapisu (szkic mozna zastapic nowym).');
    if (e.sourceKind === 'reversal') throw new LedgerError('CONFLICT', 'Nie mozna storno storna.');
    if (e.openItemId) throw new LedgerError('CONFLICT', 'Zapis powiazany z rozrachunkiem: korekte rozrachunku zatwierdza czlowiek osobno.');
    const prev = await this.d.store.getEntryByReversed(e.id);
    if (prev) return { entry: prev, created: false };
    const swapped: LineInput[] = e.lines.map((l) => ({ accountCode: l.accountCode, side: l.side === 'debit' ? 'credit' : 'debit', amountMinor: l.amountMinor }));
    const res = await this.buildDraft({ bookedOn, description: `Storno: ${e.description}`.slice(0, 200), sourceKind: 'reversal', sourceRef: `rev:${e.id}`, lines: swapped, reversesEntryId: e.id }, actor);
    if (res.created) await this.audit(actor, 'ledger.entry.reversal_drafted', { entry_id: e.id, reversal_id: res.entry.id });
    return res;
  }

  // ---- P2P ----

  /** Szkic zapisu faktury kosztowej z P2P: Wn koszt (+VAT), Ma zobowiazanie; rozrachunek "pending" do zaksiegowania. Idempotentne po invoiceId. */
  async draftFromP2pInvoice(fact: P2pInvoiceFact, actor: LedgerActor): Promise<{ entry: Entry; created: boolean }> {
    this.positive(fact.netMinor, 'Netto');
    if (!Number.isSafeInteger(fact.vatMinor) || fact.vatMinor < 0) throw new LedgerError('INVALID', 'VAT: nieujemna liczba calkowita.');
    this.checkDate(fact.dueDate);
    if (!/^[A-Za-z0-9_:-]{1,64}$/.test(fact.partnerRef) || !/^[A-Za-z0-9/_.-]{1,64}$/.test(fact.docRef)) throw new LedgerError('INVALID', 'Zla referencja kontrahenta lub dokumentu.');
    const sourceRef = fact.invoiceId;
    const existing = await this.d.store.getEntryBySource('p2p', sourceRef);
    if (existing) return { entry: existing, created: false };
    if ((await this.d.store.listOpenItems()).some((i) => i.kind === 'payable' && i.docRef === fact.docRef)) throw new LedgerError('CONFLICT', 'Dokument ma juz rozrachunek.');
    const total = fact.netMinor + fact.vatMinor;
    const lines: LineInput[] = [{ accountCode: fact.expenseAccount, side: 'debit', amountMinor: fact.netMinor }];
    if (fact.vatMinor > 0) lines.push({ accountCode: this.acc.vat, side: 'debit', amountMinor: fact.vatMinor });
    lines.push({ accountCode: this.acc.payable, side: 'credit', amountMinor: total });
    const itemId = this.id();
    const res = await this.buildDraft({ bookedOn: fact.bookedOn, description: `Faktura kosztowa ${fact.docRef}`, sourceKind: 'p2p', sourceRef, lines, openItemId: itemId, openItemEffect: 'activate' }, actor);
    if (!res.created) return res;
    await this.d.store.insertOpenItem({ id: itemId, partnerRef: fact.partnerRef, kind: 'payable', docRef: fact.docRef, amountMinor: total, openMinor: total, dueDate: fact.dueDate, status: 'pending', entryId: res.entry.id, createdAt: this.nowIso() });
    await this.queuePost(res.entry, actor);
    return res;
  }

  // ---- sprzedaz ----

  /**
   * Szkic zapisu przychodu ze sprzedazy fakturowanej: Wn rozrachunki z odbiorcami (brutto), Ma przychod (netto), Ma VAT nalezny.
   * Zawsze draft (zaksiegowac moze tylko czlowiek, cztery oczy); idempotentne po invoiceId (zrodlo `fv:<invoiceId>`, rodzaj manual,
   * wiec bez zmiany ograniczen tabeli). Bez rozrachunku: numer faktury nadawany jest dopiero przy zatwierdzeniu.
   */
  async draftFromSalesInvoice(fact: SalesInvoiceFact, actor: LedgerActor): Promise<{ entry: Entry; created: boolean }> {
    this.positive(fact.netMinor, 'Netto');
    if (!Number.isSafeInteger(fact.vatMinor) || fact.vatMinor < 0) throw new LedgerError('INVALID', 'VAT: nieujemna liczba calkowita.');
    if (!/^[A-Za-z0-9_:-]{1,64}$/.test(fact.invoiceId)) throw new LedgerError('INVALID', 'Zla referencja faktury.');
    const lines: LineInput[] = [
      { accountCode: this.acc.receivable, side: 'debit', amountMinor: fact.netMinor + fact.vatMinor },
      { accountCode: this.acc.revenue, side: 'credit', amountMinor: fact.netMinor },
    ];
    if (fact.vatMinor > 0) lines.push({ accountCode: this.acc.vatDue, side: 'credit', amountMinor: fact.vatMinor });
    const res = await this.buildDraft({ bookedOn: fact.bookedOn, description: 'Sprzedaz fakturowana (szkic)', sourceKind: 'manual', sourceRef: `fv:${fact.invoiceId}`, lines }, actor);
    if (res.created) await this.queuePost(res.entry, actor);
    return res;
  }

  // ---- wyciagi bankowe ----

  private maskReference(raw: string): string {
    const cleaned = raw.replace(/\d{10,}/g, '[nr]').replace(/[^\p{L}\p{N} /._:,\-[\]]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
    return cleaned.length > 0 ? cleaned : '-';
  }

  /** Import wyciagu przez port (tylko odczyt, tryb draft). Idempotentny po (statementRef, lineRef). */
  async importStatement(statementRef: string, actor: LedgerActor): Promise<{ imported: number; duplicates: number }> {
    if (!this.d.bank) throw new LedgerError('CONFLICT', 'Brak konektora wyciagow bankowych.');
    if (this.d.bank.mode !== 'draft') throw new LedgerError('FORBIDDEN', 'Konektor banku musi dzialac w trybie draft.');
    if (!/^[A-Za-z0-9_:-]{1,64}$/.test(statementRef)) throw new LedgerError('INVALID', 'Zla referencja wyciagu.');
    const raw = await this.d.bank.fetchStatement(statementRef);
    let imported = 0;
    let duplicates = 0;
    for (const r of raw) {
      this.checkDate(r.bookedOn);
      if (!Number.isSafeInteger(r.amountMinor) || r.amountMinor === 0) throw new LedgerError('INVALID', 'Kwota wiersza wyciagu: niezerowa liczba calkowita.');
      if (!/^[A-Za-z0-9_:-]{1,64}$/.test(r.lineRef)) throw new LedgerError('INVALID', 'Zla referencja wiersza.');
      const res = await this.d.store.insertBankLine({ id: this.id(), statementRef, lineRef: r.lineRef, bookedOn: r.bookedOn, amountMinor: r.amountMinor, reference: this.maskReference(r.reference), status: 'imported', openItemId: null, entryId: null, importedAt: this.nowIso() });
      if (res.created) imported += 1;
      else duplicates += 1;
    }
    await this.audit(actor, 'ledger.bank.imported', { ref_hash: refHash(statementRef), imported, duplicates });
    return { imported, duplicates };
  }

  /** Dopasowanie wiersza do jednego otwartego rozrachunku (po numerze dokumentu w tytule, znaku i kwocie). Tworzy WYLACZNIE szkic zapisu. */
  async matchBankLine(lineId: string, actor: LedgerActor): Promise<{ status: 'matched' | 'unmatched'; entry?: Entry }> {
    const line = await this.d.store.getBankLine(lineId);
    if (!line) throw new LedgerError('NOT_FOUND', 'Nie znaleziono wiersza wyciagu.');
    if (line.status === 'matched') {
      const e = line.entryId ? await this.d.store.getEntry(line.entryId) : undefined;
      return e ? { status: 'matched', entry: e } : { status: 'matched' };
    }
    const wanted = line.amountMinor > 0 ? 'receivable' : 'payable';
    const abs = Math.abs(line.amountMinor);
    const ref = line.reference.toLowerCase();
    const cands = (await this.d.store.listOpenItems('open')).filter((i) => i.kind === wanted && ref.includes(i.docRef.toLowerCase()) && abs <= i.openMinor);
    const target = cands.length === 1 ? cands[0] : undefined;
    if (!target) {
      await this.d.store.updateBankLine(line.id, { status: 'unmatched' });
      await this.d.inbox.enqueue({ intentId: `ledger-bank-unmatched:${line.id}`, agentId: actor.kind === 'agent' ? actor.id : LEDGER_AGENT_ID, type: LEDGER_POST_INTENT, requiresContentPreview: false, payload: { bank_line_id: line.id, candidates: cands.length }, taint: 'internal' });
      return { status: 'unmatched' };
    }
    const lines: LineInput[] =
      wanted === 'receivable'
        ? [
            { accountCode: this.acc.bank, side: 'debit', amountMinor: abs },
            { accountCode: this.acc.receivable, side: 'credit', amountMinor: abs },
          ]
        : [
            { accountCode: this.acc.payable, side: 'debit', amountMinor: abs },
            { accountCode: this.acc.bank, side: 'credit', amountMinor: abs },
          ];
    const res = await this.buildDraft({ bookedOn: line.bookedOn, description: `Wyciag ${line.statementRef} ${target.docRef}`, sourceKind: 'bank', sourceRef: `${line.statementRef}:${line.lineRef}`, lines, openItemId: target.id, openItemEffect: 'settle', settleMinor: abs }, actor);
    await this.d.store.updateBankLine(line.id, { status: 'matched', openItemId: target.id, entryId: res.entry.id });
    if (res.created) await this.queuePost(res.entry, actor);
    return { status: 'matched', entry: res.entry };
  }

  // ---- zamkniecie okresu ----

  /** Wniosek o zamkniecie okresu (czlowiek lub agent): okres bez szkicow; pozycja inboxu. Samo zamkniecie tylko decyzja czlowieka. */
  async requestClose(period: string, actor: LedgerActor): Promise<{ request: CloseRequest; created: boolean }> {
    if (!PERIOD_RE.test(period)) throw new LedgerError('INVALID', 'Okres: RRRR-MM.');
    const p = await this.d.store.getPeriod(period);
    if (!p) throw new LedgerError('NOT_FOUND', 'Nieznany okres.');
    if (p.status === 'closed') throw new LedgerError('CONFLICT', 'Okres juz zamkniety.');
    const drafts = await this.d.store.listEntries(period, 'draft');
    if (drafts.length > 0) throw new LedgerError('CONFLICT', `Okres ma ${drafts.length} niezaksiegowanych szkicow.`);
    const intentId = `ledger-close:${period}`;
    const res = await this.d.store.insertCloseRequest({ period, status: 'pending', requestedBy: actor.id, intentId, requestedAt: this.nowIso(), decidedBy: null, decidedAt: null });
    if (res.created) {
      await this.d.inbox.enqueue({ intentId, agentId: actor.kind === 'agent' ? actor.id : LEDGER_AGENT_ID, type: LEDGER_CLOSE_INTENT, requiresContentPreview: true, payload: { period }, taint: 'internal' });
      await this.audit(actor, 'ledger.close.requested', { period });
    }
    return res;
  }

  /** Decyzja o zamknieciu: tylko czlowiek, inny niz wnioskujacy czlowiek (cztery oczy). Zamkniecie jest nieodwracalne. */
  async decideClose(period: string, approve: boolean, actor: LedgerActor): Promise<{ request: CloseRequest; period: Period }> {
    this.requireHuman(actor, 'Zamkniecie okresu');
    const req = await this.d.store.getCloseRequest(period);
    const p = await this.d.store.getPeriod(period);
    if (!req || !p) throw new LedgerError('NOT_FOUND', 'Brak wniosku o zamkniecie.');
    if (req.status !== 'pending') {
      if (req.status === 'approved' && approve) return { request: req, period: p };
      throw new LedgerError('CONFLICT', 'Wniosek juz rozpatrzony.');
    }
    if (req.requestedBy === actor.id) throw new LedgerError('FORBIDDEN', 'Cztery oczy: wniosku nie zatwierdza jego autor.');
    if (approve && (await this.d.store.listEntries(period, 'draft')).length > 0) throw new LedgerError('CONFLICT', 'Pojawily sie niezaksiegowane szkice.');
    const decided = await this.d.store.decideCloseRequest(period, approve ? 'approved' : 'rejected', actor.id, this.nowIso());
    if (!decided) throw new LedgerError('CONFLICT', 'Wniosek juz rozpatrzony.');
    const closed = approve ? ((await this.d.store.closePeriod(period, actor.id, this.nowIso())) ?? p) : p;
    await this.audit(actor, approve ? 'ledger.period.closed' : 'ledger.close.rejected', { period });
    return { request: decided, period: closed };
  }

  async trialBalance(period: string): Promise<{ rows: TrialRow[]; balanced: boolean }> {
    const rows = await this.d.store.trialBalance(period);
    const d = rows.reduce((s, r) => s + r.debitMinor, 0);
    const c = rows.reduce((s, r) => s + r.creditMinor, 0);
    return { rows, balanced: d === c };
  }

  async listBankLines(status?: BankLine['status']): Promise<BankLine[]> {
    return this.d.store.listBankLines(status);
  }
}
