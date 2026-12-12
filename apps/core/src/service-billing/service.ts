import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { isDate, type Actor, type ProjectDirectory } from '../table-kit/table.js';
import type { InvoiceDraftPort } from './ports.js';
import type { ServiceBillingStore } from './store.js';
import {
  BILLING_CURRENCY,
  BILLING_DRAFTER_ID,
  BILLING_DRAFT_INTENT,
  DEFAULT_VAT_RATE_BP,
  MAX_MINUTES_PER_ENTRY,
  settleTimeAndMaterial,
  vatMinor,
  type InvoiceDraft,
  type InvoiceDraftLine,
  type RateCard,
  type Settlement,
  type TimeEntry,
} from './types.js';
import { refHash } from '../audit/meta.js';

export type ServiceBillingErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class ServiceBillingError extends Error {
  constructor(
    readonly code: ServiceBillingErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ServiceBillingError';
  }
}
export type ServiceBillingActor = Actor;

export interface ServiceBillingServiceDeps {
  clock: Clock;
  store: ServiceBillingStore;
  projects: ProjectDirectory;
  invoiceDrafts: InvoiceDraftPort;
  inbox: InboxSink;
  audit: AuditSink;
  vatRateBp?: number;
  newId?: () => string;
}

const text = (v: string, max: number, what: string): string => {
  const t = (v ?? '').trim();
  if (t.length < 1 || t.length > max) throw new ServiceBillingError('INVALID', `${what}: 1-${String(max)} znakow.`);
  return t;
};
const minor = (n: number, what: string, allowZero: boolean): number => {
  if (!Number.isSafeInteger(n) || n < (allowZero ? 0 : 1) || n > 100_000_000_000) throw new ServiceBillingError('INVALID', `${what}: calkowita liczba groszy.`);
  return n;
};

/** Cenniki, wpisy czasu, rozliczenia i szkice faktur. Zatwierdzenia czlowieka; nic nie wystawia faktury. */
export class ServiceBillingService {
  private readonly id: () => string;
  private readonly vatRateBp: number;
  constructor(private readonly d: ServiceBillingServiceDeps) {
    this.id = d.newId ?? randomUUID;
    this.vatRateBp = d.vatRateBp ?? DEFAULT_VAT_RATE_BP;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }
  private async audit(actor: ServiceBillingActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }
  private requireHuman(actor: ServiceBillingActor, what: string): void {
    if (actor.kind !== 'human') throw new ServiceBillingError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }

  // ---------- Cenniki ----------

  async addRateCard(input: { clientRef: string; role: string; hourlyRateMinor: number; validFrom: string; validTo?: string | null }, actor: ServiceBillingActor): Promise<{ rate: RateCard; created: boolean }> {
    const clientRef = text(input.clientRef, 100, 'clientRef');
    const role = text(input.role, 100, 'Rola');
    const hourlyRateMinor = minor(input.hourlyRateMinor, 'Stawka godzinowa', false);
    if (!isDate(input.validFrom)) throw new ServiceBillingError('INVALID', 'validFrom: RRRR-MM-DD.');
    const validTo = input.validTo ?? null;
    if (validTo !== null && (!isDate(validTo) || validTo < input.validFrom)) throw new ServiceBillingError('INVALID', 'validTo: RRRR-MM-DD, nie wczesniej niz validFrom.');
    const res = await this.d.store.rates.insert({ id: this.id(), clientRef, role, hourlyRateMinor, currency: BILLING_CURRENCY, validFrom: input.validFrom, validTo, createdAt: this.nowIso() });
    if (res.created) await this.audit(actor, 'service_billing.rate.added', { rate_id: res.row.id, ref_hash: refHash(clientRef) });
    return { rate: res.row, created: res.created };
  }

  // ---------- Wpisy czasu ----------

  async logTime(
    input: { entryKey: string; projectId: string; clientRef: string; workedOn: string; minutes: number; role: string; description: string; billable?: boolean },
    actor: ServiceBillingActor,
  ): Promise<{ entry: TimeEntry; created: boolean }> {
    const entryKey = text(input.entryKey, 200, 'entryKey');
    if (!Number.isInteger(input.minutes) || input.minutes < 1 || input.minutes > MAX_MINUTES_PER_ENTRY) throw new ServiceBillingError('INVALID', `Minuty: calkowite 1-${String(MAX_MINUTES_PER_ENTRY)}.`);
    if (!isDate(input.workedOn)) throw new ServiceBillingError('INVALID', 'Data pracy: RRRR-MM-DD.');
    const clientRef = text(input.clientRef, 100, 'clientRef');
    const role = text(input.role, 100, 'Rola');
    const description = text(input.description, 500, 'Opis');
    const project = input.projectId ? await this.d.projects.get(input.projectId) : undefined;
    if (!project) throw new ServiceBillingError('NOT_FOUND', 'Nie znaleziono projektu.');
    const res = await this.d.store.entries.insert({
      id: this.id(),
      entryKey,
      projectId: project.id,
      clientRef,
      workedOn: input.workedOn,
      minutes: input.minutes,
      role,
      description,
      billable: input.billable !== false,
      status: 'draft',
      approvedBy: null,
      invoiceDraftId: null,
      createdAt: this.nowIso(),
      approvedAt: null,
    });
    if (res.created) await this.audit(actor, 'service_billing.time.logged', { entry_id: res.row.id, project_id: project.id, minutes: input.minutes });
    return { entry: res.row, created: res.created };
  }

  /** Zatwierdzenie wpisu czasu: tylko czlowiek; idempotentne dla juz zatwierdzonego. */
  async approveEntry(entryId: string, actor: ServiceBillingActor): Promise<TimeEntry> {
    this.requireHuman(actor, 'Zatwierdzenie wpisu czasu');
    const e = await this.d.store.entries.get(entryId);
    if (!e) throw new ServiceBillingError('NOT_FOUND', 'Nie znaleziono wpisu czasu.');
    if (e.status !== 'draft') return e;
    const next = await this.d.store.entries.update(entryId, { status: 'approved', approvedBy: actor.id, approvedAt: this.nowIso() });
    await this.audit(actor, 'service_billing.time.approved', { entry_id: entryId });
    return next ?? e;
  }

  // ---------- Rozliczenie i szkice ----------

  private checkPeriod(from: string, to: string): void {
    if (!isDate(from) || !isDate(to) || to < from) throw new ServiceBillingError('INVALID', 'Okres: RRRR-MM-DD, koniec nie wczesniej niz poczatek.');
  }

  /** Podglad rozliczenia T&M (bez zapisu). */
  async previewSettlement(clientRef: string, from: string, to: string): Promise<Settlement> {
    this.checkPeriod(from, to);
    const [entries, cards] = await Promise.all([this.d.store.entries.list({ clientRef }), this.d.store.rates.list({ clientRef })]);
    return settleTimeAndMaterial(entries, cards, clientRef, from, to);
  }

  /**
   * Tworzy szkic faktury z zatwierdzonych billable wpisow okresu i pozycji ryczaltowych (fixed); wpisy oznacza jako invoiced.
   * Idempotentne po (clientRef, okres). Agent moze zaproponowac (trafia do inboxu), zatwierdza wylacznie czlowiek.
   */
  async createInvoiceDraft(
    input: { clientRef: string; periodFrom: string; periodTo: string; fixed?: { description: string; amountMinor: number }[] },
    actor: ServiceBillingActor,
  ): Promise<{ draft: InvoiceDraft; lines: InvoiceDraftLine[]; created: boolean }> {
    const clientRef = text(input.clientRef, 100, 'clientRef');
    this.checkPeriod(input.periodFrom, input.periodTo);
    const existing = (await this.d.store.drafts.list({ clientRef, periodFrom: input.periodFrom, periodTo: input.periodTo }))[0];
    if (existing) return { draft: existing, lines: await this.d.store.lines.list({ draftId: existing.id }), created: false };
    const fixed = (input.fixed ?? []).map((f) => ({ description: text(f.description, 500, 'Opis pozycji ryczaltowej'), amountMinor: minor(f.amountMinor, 'Kwota ryczaltu', false) }));
    const st = await this.previewSettlement(clientRef, input.periodFrom, input.periodTo);
    if (st.missingRate.length > 0) throw new ServiceBillingError('INVALID', `Brak stawki dla ${String(st.missingRate.length)} wpisow; uzupelnij cennik.`);
    if (st.lines.length === 0 && fixed.length === 0) throw new ServiceBillingError('INVALID', 'Brak zatwierdzonych wpisow billable ani pozycji ryczaltowych w okresie.');
    const netMinor = st.netMinor + fixed.reduce((s, f) => s + f.amountMinor, 0);
    const vat = vatMinor(netMinor, this.vatRateBp);
    const now = this.nowIso();
    const draftId = this.id();
    const ins = await this.d.store.drafts.insert({
      id: draftId,
      clientRef,
      periodFrom: input.periodFrom,
      periodTo: input.periodTo,
      currency: BILLING_CURRENCY,
      netMinor,
      vatRateBp: this.vatRateBp,
      vatMinor: vat,
      grossMinor: netMinor + vat,
      status: 'draft',
      approvedBy: null,
      externalRef: null,
      createdAt: now,
      approvedAt: null,
      handedOffAt: null,
    });
    if (!ins.created) return { draft: ins.row, lines: await this.d.store.lines.list({ draftId: ins.row.id }), created: false };
    const lines: InvoiceDraftLine[] = [];
    for (const l of st.lines) {
      const r = await this.d.store.lines.insert({ id: this.id(), draftId, kind: 'time', entryId: l.entryId, description: l.description, minutes: l.minutes, rateMinor: l.rateMinor, amountMinor: l.amountMinor, createdAt: now });
      lines.push(r.row);
      await this.d.store.entries.update(l.entryId, { status: 'invoiced', invoiceDraftId: draftId });
    }
    for (const f of fixed) {
      const r = await this.d.store.lines.insert({ id: this.id(), draftId, kind: 'fixed', entryId: null, description: f.description, minutes: null, rateMinor: null, amountMinor: f.amountMinor, createdAt: now });
      lines.push(r.row);
    }
    await this.d.inbox.enqueue({
      intentId: draftId,
      agentId: actor.kind === 'agent' ? actor.id : BILLING_DRAFTER_ID,
      type: BILLING_DRAFT_INTENT,
      requiresContentPreview: true,
      payload: { draftId, clientRef, periodFrom: input.periodFrom, periodTo: input.periodTo, netMinor, grossMinor: ins.row.grossMinor },
    });
    await this.audit(actor, 'service_billing.draft.created', { draft_id: draftId, ref_hash: refHash(clientRef), net_minor: netMinor, lines: lines.length });
    return { draft: ins.row, lines, created: true };
  }

  /** Zatwierdzenie szkicu: tylko czlowiek. */
  async approveDraft(draftId: string, actor: ServiceBillingActor): Promise<InvoiceDraft> {
    this.requireHuman(actor, 'Zatwierdzenie szkicu faktury');
    const dr = await this.d.store.drafts.get(draftId);
    if (!dr) throw new ServiceBillingError('NOT_FOUND', 'Nie znaleziono szkicu faktury.');
    if (dr.status !== 'draft') throw new ServiceBillingError('CONFLICT', 'Szkic jest juz zatwierdzony.');
    const next = await this.d.store.drafts.update(draftId, { status: 'approved', approvedBy: actor.id, approvedAt: this.nowIso() });
    await this.audit(actor, 'service_billing.draft.approved', { draft_id: draftId });
    return next ?? dr;
  }

  /** Przekazanie zatwierdzonego szkicu przez port (nie wystawia faktury). Tylko czlowiek; powtorzenie zwraca ten sam wynik. */
  async handOffDraft(draftId: string, actor: ServiceBillingActor): Promise<InvoiceDraft> {
    this.requireHuman(actor, 'Przekazanie szkicu faktury');
    const dr = await this.d.store.drafts.get(draftId);
    if (!dr) throw new ServiceBillingError('NOT_FOUND', 'Nie znaleziono szkicu faktury.');
    if (dr.status === 'handed_off') return dr;
    if (dr.status !== 'approved') throw new ServiceBillingError('CONFLICT', 'Przekazac mozna tylko zatwierdzony szkic.');
    const lines = await this.d.store.lines.list({ draftId });
    const { externalRef } = await this.d.invoiceDrafts.handOff({
      draftId,
      clientRef: dr.clientRef,
      periodFrom: dr.periodFrom,
      periodTo: dr.periodTo,
      currency: dr.currency,
      netMinor: dr.netMinor,
      vatRateBp: dr.vatRateBp,
      vatMinor: dr.vatMinor,
      grossMinor: dr.grossMinor,
      lines: lines.map((l) => ({ description: l.description, amountMinor: l.amountMinor })),
    });
    const next = await this.d.store.drafts.update(draftId, { status: 'handed_off', externalRef, handedOffAt: this.nowIso() });
    await this.audit(actor, 'service_billing.draft.handed_off', { draft_id: draftId, ref_hash: refHash(externalRef) });
    return next ?? dr;
  }
}
