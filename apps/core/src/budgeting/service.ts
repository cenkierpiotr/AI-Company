import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { BudgetingStore } from './store.js';
import { BUDGETING_AGENT_ID, BUDGET_APPROVE_INTENT, BUDGET_VARIANCE_INTENT, type ActualsPort, type Budget, type BudgetLine, type CostCenter, type ForecastLine, type VariancePoint } from './types.js';

export type BudgetingErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class BudgetingError extends Error {
  constructor(
    readonly code: BudgetingErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'BudgetingError';
  }
}

export interface BudgetingActor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export interface BudgetingServiceDeps {
  clock: Clock;
  store: BudgetingStore;
  actuals: ActualsPort;
  inbox: InboxSink;
  audit: AuditSink;
  /** Prog alertu odchylenia w punktach bazowych planu (domyslnie 1000 = 10%). */
  varianceThresholdBps?: number;
  newId?: () => string;
}

export const DEFAULT_VARIANCE_BPS = 1000;
const CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,19}$/;
export const APPROVAL_MARK = 'approval';

const validMinor = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const periodOf = (year: number, month: number): string => `${year}-${String(month).padStart(2, '0')}`;

/** Budzet roczny, centra kosztow, forecast i odchylenia. Zatwierdzenie budzetu tylko czlowiek. */
export class BudgetingService {
  private readonly id: () => string;
  private readonly thresholdBps: number;
  constructor(private readonly d: BudgetingServiceDeps) {
    this.id = d.newId ?? randomUUID;
    const t = d.varianceThresholdBps ?? DEFAULT_VARIANCE_BPS;
    this.thresholdBps = Number.isInteger(t) && t >= 1 && t <= 100_000 ? t : DEFAULT_VARIANCE_BPS;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }

  private async audit(actor: BudgetingActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }

  private async mustBudget(id: string): Promise<Budget> {
    const b = await this.d.store.getBudget(id);
    if (!b) throw new BudgetingError('NOT_FOUND', 'Nie znaleziono budzetu.');
    return b;
  }

  private validateLines(budgetId: string, lines: readonly { month: number; planMinor: number }[]): BudgetLine[] {
    const seen = new Set<number>();
    for (const l of lines) {
      if (!Number.isInteger(l.month) || l.month < 1 || l.month > 12) throw new BudgetingError('INVALID', 'Miesiac planu: 1-12.');
      if (!validMinor(l.planMinor)) throw new BudgetingError('INVALID', 'Plan: liczba calkowita nieujemna.');
      if (seen.has(l.month)) throw new BudgetingError('INVALID', 'Zdublowany miesiac planu.');
      seen.add(l.month);
    }
    return lines.map((l) => ({ budgetId, month: l.month, planMinor: l.planMinor })).sort((a, b) => a.month - b.month);
  }

  async createCostCenter(input: { code: string; name: string }, actor: BudgetingActor): Promise<{ costCenter: CostCenter; created: boolean }> {
    const code = input.code.trim().toUpperCase();
    const name = input.name.trim();
    if (!CODE_RE.test(code)) throw new BudgetingError('INVALID', 'Kod centrum: 2-20 znakow A-Z, 0-9, myslnik.');
    if (name.length < 1 || name.length > 200) throw new BudgetingError('INVALID', 'Nazwa centrum: 1-200 znakow.');
    const r = await this.d.store.insertCostCenter({ id: this.id(), code, name, status: 'open', createdAt: this.nowIso() });
    if (r.created) await this.audit(actor, 'budgeting.cost_center.created', { cost_center_id: r.costCenter.id });
    return r;
  }

  async closeCostCenter(costCenterId: string, actor: BudgetingActor): Promise<CostCenter> {
    if (actor.kind !== 'human') throw new BudgetingError('FORBIDDEN', 'Zamkniecie centrum kosztow: wymagana decyzja czlowieka.');
    const c = await this.d.store.closeCostCenter(costCenterId);
    if (!c) throw new BudgetingError('NOT_FOUND', 'Nie znaleziono centrum kosztow.');
    await this.audit(actor, 'budgeting.cost_center.closed', { cost_center_id: c.id });
    return c;
  }

  /** Szkic budzetu rocznego dla centrum; idempotentny po (rok, centrum). Plan miesieczny opcjonalny. */
  async createBudget(input: { fiscalYear: number; costCenterId: string; lines?: { month: number; planMinor: number }[] }, actor: BudgetingActor): Promise<{ budget: Budget; created: boolean }> {
    if (!Number.isInteger(input.fiscalYear) || input.fiscalYear < 2000 || input.fiscalYear > 2100) throw new BudgetingError('INVALID', 'Rok budzetowy: 2000-2100.');
    const cc = await this.d.store.getCostCenter(input.costCenterId);
    if (!cc) throw new BudgetingError('NOT_FOUND', 'Nie znaleziono centrum kosztow.');
    if (cc.status !== 'open') throw new BudgetingError('CONFLICT', 'Centrum kosztow zamkniete.');
    const lines = input.lines ? this.validateLines('', input.lines) : [];
    const r = await this.d.store.insertBudget({ id: this.id(), fiscalYear: input.fiscalYear, costCenterId: cc.id, status: 'draft', approvedBy: null, approvedAt: null, createdAt: this.nowIso() });
    if (r.created) {
      await this.audit(actor, 'budgeting.budget.created', { budget_id: r.budget.id, fiscal_year: input.fiscalYear });
      if (lines.length > 0) await this.d.store.replaceLines(r.budget.id, lines.map((l) => ({ ...l, budgetId: r.budget.id })));
    }
    return r;
  }

  /** Zmiana planu: tylko szkic; zatwierdzony budzet jest niezmienny. */
  async setLines(budgetId: string, lines: { month: number; planMinor: number }[], actor: BudgetingActor): Promise<BudgetLine[]> {
    const b = await this.mustBudget(budgetId);
    if (b.status !== 'draft') throw new BudgetingError('CONFLICT', 'Budzet zatwierdzony jest niezmienny.');
    const v = this.validateLines(b.id, lines);
    if (!(await this.d.store.replaceLines(b.id, v))) throw new BudgetingError('CONFLICT', 'Budzet zatwierdzony jest niezmienny.');
    await this.audit(actor, 'budgeting.budget.lines_set', { budget_id: b.id, months: v.length });
    return this.d.store.listLines(b.id);
  }

  /** Wniosek o zatwierdzenie (pozycja inboxu); wymaga kompletnego planu 12 miesiecy; idempotentny. */
  async requestApproval(budgetId: string, actor: BudgetingActor): Promise<{ intentId: string | null; created: boolean }> {
    const b = await this.mustBudget(budgetId);
    if (b.status !== 'draft') throw new BudgetingError('CONFLICT', 'Budzet nie jest szkicem.');
    const lines = await this.d.store.listLines(b.id);
    if (lines.length !== 12) throw new BudgetingError('INVALID', 'Plan wymaga wszystkich 12 miesiecy.');
    if (!(await this.d.store.markVarianceAlert(b.id, APPROVAL_MARK, this.nowIso()))) return { intentId: null, created: false };
    const intentId = this.id();
    await this.d.inbox.enqueue({
      intentId,
      agentId: actor.kind === 'agent' ? actor.id : BUDGETING_AGENT_ID,
      type: BUDGET_APPROVE_INTENT,
      requiresContentPreview: true,
      payload: { budget_id: b.id, fiscal_year: b.fiscalYear, cost_center_id: b.costCenterId },
      taint: 'internal',
    });
    await this.audit(actor, 'budgeting.budget.approval_requested', { budget_id: b.id, intent_id: intentId });
    return { intentId, created: true };
  }

  /** Zatwierdzenie budzetu: wylacznie czlowiek. */
  async approveBudget(budgetId: string, actor: BudgetingActor): Promise<Budget> {
    if (actor.kind !== 'human') throw new BudgetingError('FORBIDDEN', 'Zatwierdzenie budzetu: wymagana decyzja czlowieka.');
    const b = await this.mustBudget(budgetId);
    if ((await this.d.store.listLines(b.id)).length !== 12) throw new BudgetingError('INVALID', 'Plan wymaga wszystkich 12 miesiecy.');
    const next = await this.d.store.approveBudget(b.id, actor.id, this.nowIso());
    if (!next) throw new BudgetingError('CONFLICT', 'Budzet juz zatwierdzony.');
    await this.audit(actor, 'budgeting.budget.approved', { budget_id: b.id });
    return next;
  }

  /** Pobiera wykonanie z portu (ksiegi) dla miesiecy roku budzetu; brak danych = pomijamy. Zwraca liczbe zmienionych miesiecy. */
  async syncActuals(budgetId: string, actor: BudgetingActor): Promise<number> {
    const b = await this.mustBudget(budgetId);
    const cc = await this.d.store.getCostCenter(b.costCenterId);
    if (!cc) throw new BudgetingError('NOT_FOUND', 'Nie znaleziono centrum kosztow.');
    let changed = 0;
    for (let m = 1; m <= 12; m += 1) {
      const period = periodOf(b.fiscalYear, m);
      const v = await this.d.actuals.actualFor(cc.code, period);
      if (v === null) continue;
      if (!validMinor(v)) throw new BudgetingError('INVALID', `Zle wykonanie dla ${period}.`);
      if (await this.d.store.upsertActual({ costCenterId: cc.id, period, actualMinor: v })) changed += 1;
    }
    if (changed > 0) await this.audit(actor, 'budgeting.actuals.synced', { budget_id: b.id, months: changed });
    return changed;
  }

  /** Odchylenia plan vs wykonanie per miesiac (bez zapisu). */
  async variance(budgetId: string): Promise<VariancePoint[]> {
    const b = await this.mustBudget(budgetId);
    const lines = await this.d.store.listLines(b.id);
    const actuals = new Map((await this.d.store.listActuals(b.costCenterId, b.fiscalYear)).map((a) => [a.period, a.actualMinor]));
    return lines.map((l) => {
      const actual = actuals.get(periodOf(b.fiscalYear, l.month)) ?? null;
      const delta = actual === null ? null : actual - l.planMinor;
      const bps = delta === null || l.planMinor === 0 ? null : Math.round((delta * 10_000) / l.planMinor);
      return { month: l.month, planMinor: l.planMinor, actualMinor: actual, deltaMinor: delta, deltaBps: bps };
    });
  }

  /**
   * Forecast: miesiace z wykonaniem = wykonanie; pozostale = plan skorygowany o dotychczasowy wspolczynnik
   * wykonania (suma wykonania / suma planu tych samych miesiecy). Bez wykonania forecast = plan.
   */
  async forecast(budgetId: string, actor: BudgetingActor): Promise<ForecastLine[]> {
    const b = await this.mustBudget(budgetId);
    const pts = await this.variance(b.id);
    let sumA = 0;
    let sumP = 0;
    for (const p of pts) {
      if (p.actualMinor !== null) {
        sumA += p.actualMinor;
        sumP += p.planMinor;
      }
    }
    const now = this.nowIso();
    const lines: ForecastLine[] = pts.map((p) => ({
      budgetId: b.id,
      month: p.month,
      forecastMinor: p.actualMinor !== null ? p.actualMinor : sumP > 0 ? Math.round((p.planMinor * sumA) / sumP) : p.planMinor,
      computedAt: now,
    }));
    await this.d.store.replaceForecast(b.id, lines);
    await this.audit(actor, 'budgeting.forecast.computed', { budget_id: b.id });
    return lines;
  }

  /** Alerty odchylen powyzej progu (raz na budzet i okres); to tylko pozycje inboxu, bez zadnych akcji. Zwraca liczbe nowych alertow. */
  async checkVariance(budgetId: string, actor: BudgetingActor): Promise<number> {
    const b = await this.mustBudget(budgetId);
    let n = 0;
    for (const p of await this.variance(b.id)) {
      if (p.deltaBps === null || Math.abs(p.deltaBps) <= this.thresholdBps) continue;
      const period = periodOf(b.fiscalYear, p.month);
      if (!(await this.d.store.markVarianceAlert(b.id, period, this.nowIso()))) continue;
      await this.d.inbox.enqueue({
        intentId: this.id(),
        agentId: actor.kind === 'agent' ? actor.id : BUDGETING_AGENT_ID,
        type: BUDGET_VARIANCE_INTENT,
        requiresContentPreview: true,
        payload: { budget_id: b.id, period, delta_bps: p.deltaBps },
        taint: 'internal',
      });
      n += 1;
    }
    if (n > 0) await this.audit(actor, 'budgeting.variance.alerted', { budget_id: b.id, count: n });
    return n;
  }

  /** Kontroling: zestawienie roku (plan, wykonanie, forecast, suma odchylen) do raportu zarzadczego. */
  async controllingReport(fiscalYear: number): Promise<{ budgetId: string; costCenterId: string; status: string; planMinor: number; actualMinor: number; forecastMinor: number }[]> {
    const out = [];
    for (const b of await this.d.store.listBudgets(fiscalYear)) {
      const pts = await this.variance(b.id);
      const fc = await this.d.store.listForecast(b.id);
      out.push({
        budgetId: b.id,
        costCenterId: b.costCenterId,
        status: b.status,
        planMinor: pts.reduce((s, p) => s + p.planMinor, 0),
        actualMinor: pts.reduce((s, p) => s + (p.actualMinor ?? 0), 0),
        forecastMinor: fc.reduce((s, p) => s + p.forecastMinor, 0),
      });
    }
    return out;
  }
}
