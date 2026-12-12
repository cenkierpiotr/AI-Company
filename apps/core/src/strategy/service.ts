import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { StrategyStore } from './store.js';
import { ACTIVATION_MARK, STRATEGY_ACTIVATE_INTENT, STRATEGY_AGENT_ID, STRATEGY_KPI_ALERT_INTENT, type KeyResult, type Kpi, type KpiDirection, type KpiPort, type Objective } from './types.js';

export type StrategyErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class StrategyError extends Error {
  constructor(
    readonly code: StrategyErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'StrategyError';
  }
}

export interface StrategyActor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export interface StrategyServiceDeps {
  clock: Clock;
  store: StrategyStore;
  kpiPort: KpiPort;
  inbox: InboxSink;
  audit: AuditSink;
  /** Prog alertu KPI w punktach bazowych celu (domyslnie 1000 = 10% gorzej niz cel). */
  kpiAlertBps?: number;
  newId?: () => string;
}

export const DEFAULT_KPI_ALERT_BPS = 1000;
const PERIOD_RE = /^\d{4}-Q[1-4]$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const KPI_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{1,29}$/;
const validValue = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

export interface ObjectiveProgress {
  objectiveId: string;
  keyResults: { id: string; title: string; progressBps: number }[];
  /** Srednia postepu rezultatow kluczowych w punktach bazowych (0-10000); null gdy brak rezultatow. */
  progressBps: number | null;
}

export interface KpiStatus {
  kpiId: string;
  code: string;
  period: string;
  value: number;
  target: number;
  /** Odchylenie w niekorzystna strone w punktach bazowych celu (0 gdy cel osiagniety). */
  adverseBps: number;
  onTrack: boolean;
}

/** Cele OKR i KPI. Aktywacja i zamkniecie celu: tylko czlowiek; agent proponuje przez inbox. */
export class StrategyService {
  private readonly id: () => string;
  private readonly alertBps: number;
  constructor(private readonly d: StrategyServiceDeps) {
    this.id = d.newId ?? randomUUID;
    const t = d.kpiAlertBps ?? DEFAULT_KPI_ALERT_BPS;
    this.alertBps = Number.isInteger(t) && t >= 1 && t <= 100_000 ? t : DEFAULT_KPI_ALERT_BPS;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }
  private async audit(actor: StrategyActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }
  private async mustObjective(id: string): Promise<Objective> {
    const o = await this.d.store.getObjective(id);
    if (!o) throw new StrategyError('NOT_FOUND', 'Nie znaleziono celu.');
    return o;
  }

  async createObjective(input: { period: string; title: string; ownerRef?: string | null }, actor: StrategyActor): Promise<{ objective: Objective; created: boolean }> {
    const title = input.title.trim();
    if (!PERIOD_RE.test(input.period)) throw new StrategyError('INVALID', 'Okres celu: RRRR-Qn.');
    if (title.length < 1 || title.length > 200) throw new StrategyError('INVALID', 'Tytul celu: 1-200 znakow.');
    const r = await this.d.store.insertObjective({ id: this.id(), period: input.period, title, status: 'draft', ownerRef: input.ownerRef ?? null, decidedBy: null, decidedAt: null, createdAt: this.nowIso() });
    if (r.created) await this.audit(actor, 'strategy.objective.created', { objective_id: r.objective.id, period: input.period });
    return r;
  }

  /** Rezultat kluczowy: tylko dla szkicu celu; cel > start; idempotentny po (cel, tytul). */
  async addKeyResult(input: { objectiveId: string; title: string; targetValue: number; startValue?: number }, actor: StrategyActor): Promise<{ keyResult: KeyResult; created: boolean }> {
    const o = await this.mustObjective(input.objectiveId);
    if (o.status !== 'draft') throw new StrategyError('CONFLICT', 'Rezultaty mozna dodawac tylko do szkicu celu.');
    const title = input.title.trim();
    const start = input.startValue ?? 0;
    if (title.length < 1 || title.length > 200) throw new StrategyError('INVALID', 'Tytul rezultatu: 1-200 znakow.');
    if (!validValue(input.targetValue) || input.targetValue < 1 || !validValue(start)) throw new StrategyError('INVALID', 'Wartosci: liczby calkowite nieujemne, cel co najmniej 1.');
    if (input.targetValue === start) throw new StrategyError('INVALID', 'Cel musi roznic sie od wartosci startowej.');
    const r = await this.d.store.insertKeyResult({ id: this.id(), objectiveId: o.id, title, targetValue: input.targetValue, startValue: start, currentValue: start, updatedAt: this.nowIso() });
    if (r.created) await this.audit(actor, 'strategy.key_result.created', { key_result_id: r.keyResult.id });
    return r;
  }

  /** Wniosek o aktywacje celu (inbox); wymaga co najmniej jednego rezultatu; idempotentny. */
  async requestActivation(objectiveId: string, actor: StrategyActor): Promise<{ intentId: string | null; created: boolean }> {
    const o = await this.mustObjective(objectiveId);
    if (o.status !== 'draft') throw new StrategyError('CONFLICT', 'Cel nie jest szkicem.');
    if ((await this.d.store.listKeyResults(o.id)).length === 0) throw new StrategyError('INVALID', 'Cel wymaga co najmniej jednego rezultatu kluczowego.');
    if (!(await this.d.store.markAlert(o.id, ACTIVATION_MARK, this.nowIso()))) return { intentId: null, created: false };
    const intentId = this.id();
    await this.d.inbox.enqueue({
      intentId,
      agentId: actor.kind === 'agent' ? actor.id : STRATEGY_AGENT_ID,
      type: STRATEGY_ACTIVATE_INTENT,
      requiresContentPreview: true,
      payload: { objective_id: o.id, period: o.period },
      taint: 'internal',
    });
    await this.audit(actor, 'strategy.objective.activation_requested', { objective_id: o.id, intent_id: intentId });
    return { intentId, created: true };
  }

  /** Aktywacja celu: wylacznie czlowiek. */
  async activateObjective(objectiveId: string, actor: StrategyActor): Promise<Objective> {
    if (actor.kind !== 'human') throw new StrategyError('FORBIDDEN', 'Aktywacja celu: wymagana decyzja czlowieka.');
    const o = await this.mustObjective(objectiveId);
    if ((await this.d.store.listKeyResults(o.id)).length === 0) throw new StrategyError('INVALID', 'Cel wymaga co najmniej jednego rezultatu kluczowego.');
    const next = await this.d.store.transitionObjective(o.id, 'draft', 'active', actor.id, this.nowIso());
    if (!next) throw new StrategyError('CONFLICT', 'Cel nie jest szkicem.');
    await this.audit(actor, 'strategy.objective.activated', { objective_id: o.id });
    return next;
  }

  /** Zamkniecie celu: wylacznie czlowiek, tylko z aktywnego. */
  async closeObjective(objectiveId: string, actor: StrategyActor): Promise<Objective> {
    if (actor.kind !== 'human') throw new StrategyError('FORBIDDEN', 'Zamkniecie celu: wymagana decyzja czlowieka.');
    const o = await this.mustObjective(objectiveId);
    const next = await this.d.store.transitionObjective(o.id, 'active', 'closed', actor.id, this.nowIso());
    if (!next) throw new StrategyError('CONFLICT', 'Zamknac mozna tylko aktywny cel.');
    await this.audit(actor, 'strategy.objective.closed', { objective_id: o.id });
    return next;
  }

  /** Aktualizacja postepu rezultatu: tylko dla aktywnego celu. */
  async recordProgress(keyResultId: string, currentValue: number, actor: StrategyActor): Promise<KeyResult> {
    if (!validValue(currentValue)) throw new StrategyError('INVALID', 'Wartosc: liczba calkowita nieujemna.');
    const k = await this.d.store.getKeyResult(keyResultId);
    if (!k) throw new StrategyError('NOT_FOUND', 'Nie znaleziono rezultatu kluczowego.');
    const o = await this.mustObjective(k.objectiveId);
    if (o.status !== 'active') throw new StrategyError('CONFLICT', 'Postep mozna zapisywac tylko dla aktywnego celu.');
    const next = await this.d.store.updateKeyResult(k.id, currentValue, this.nowIso());
    if (!next) throw new StrategyError('NOT_FOUND', 'Nie znaleziono rezultatu kluczowego.');
    await this.audit(actor, 'strategy.key_result.progress', { key_result_id: k.id });
    return next;
  }

  private static progressBps(k: KeyResult): number {
    const span = k.targetValue - k.startValue;
    const done = k.currentValue - k.startValue;
    return Math.max(0, Math.min(10_000, Math.round((done * 10_000) / span)));
  }

  async progress(objectiveId: string): Promise<ObjectiveProgress> {
    const o = await this.mustObjective(objectiveId);
    const krs = await this.d.store.listKeyResults(o.id);
    const rows = krs.map((k) => ({ id: k.id, title: k.title, progressBps: StrategyService.progressBps(k) }));
    const avg = rows.length === 0 ? null : Math.round(rows.reduce((s, r) => s + r.progressBps, 0) / rows.length);
    return { objectiveId: o.id, keyResults: rows, progressBps: avg };
  }

  async defineKpi(input: { code: string; name: string; direction: KpiDirection; target: number }, actor: StrategyActor): Promise<{ kpi: Kpi; created: boolean }> {
    const code = input.code.trim().toUpperCase();
    const name = input.name.trim();
    if (!KPI_CODE_RE.test(code)) throw new StrategyError('INVALID', 'Kod KPI: 2-30 znakow A-Z, 0-9, _ lub myslnik.');
    if (name.length < 1 || name.length > 200) throw new StrategyError('INVALID', 'Nazwa KPI: 1-200 znakow.');
    if (input.direction !== 'up' && input.direction !== 'down') throw new StrategyError('INVALID', 'Kierunek KPI: up lub down.');
    if (!validValue(input.target)) throw new StrategyError('INVALID', 'Cel KPI: liczba calkowita nieujemna.');
    const r = await this.d.store.insertKpi({ id: this.id(), code, name, direction: input.direction, target: input.target, createdAt: this.nowIso() });
    if (r.created) await this.audit(actor, 'strategy.kpi.defined', { kpi_id: r.kpi.id });
    return r;
  }

  /** Pobiera odczyt KPI z portu dla miesiaca; brak danych = 0 zmian. Zwraca true gdy zapisano nowa wartosc. */
  async syncKpi(kpiId: string, period: string, actor: StrategyActor): Promise<boolean> {
    if (!MONTH_RE.test(period)) throw new StrategyError('INVALID', 'Okres odczytu: RRRR-MM.');
    const k = await this.d.store.getKpi(kpiId);
    if (!k) throw new StrategyError('NOT_FOUND', 'Nie znaleziono KPI.');
    const v = await this.d.kpiPort.valueFor(k.code, period);
    if (v === null) return false;
    if (!validValue(v)) throw new StrategyError('INVALID', `Zly odczyt KPI dla ${period}.`);
    const changed = await this.d.store.upsertReading({ kpiId: k.id, period, value: v });
    if (changed) await this.audit(actor, 'strategy.kpi.synced', { kpi_id: k.id, period });
    return changed;
  }

  private status(k: Kpi, period: string, value: number): KpiStatus {
    const gap = k.direction === 'up' ? k.target - value : value - k.target;
    const adverse = gap <= 0 ? 0 : k.target === 0 ? 10_000 : Math.round((gap * 10_000) / k.target);
    return { kpiId: k.id, code: k.code, period, value, target: k.target, adverseBps: adverse, onTrack: adverse < this.alertBps };
  }

  async kpiStatuses(kpiId: string): Promise<KpiStatus[]> {
    const k = await this.d.store.getKpi(kpiId);
    if (!k) throw new StrategyError('NOT_FOUND', 'Nie znaleziono KPI.');
    return (await this.d.store.listReadings(k.id)).map((r) => this.status(k, r.period, r.value));
  }

  /** Alert KPI poza progiem: pozycja inboxu raz na (KPI, okres); zero akcji poza inboxem. Zwraca liczbe nowych alertow. */
  async checkKpis(actor: StrategyActor): Promise<number> {
    let n = 0;
    for (const k of await this.d.store.listKpis()) {
      for (const r of await this.d.store.listReadings(k.id)) {
        const st = this.status(k, r.period, r.value);
        if (st.onTrack) continue;
        if (!(await this.d.store.markAlert(k.id, r.period, this.nowIso()))) continue;
        const intentId = this.id();
        await this.d.inbox.enqueue({
          intentId,
          agentId: actor.kind === 'agent' ? actor.id : STRATEGY_AGENT_ID,
          type: STRATEGY_KPI_ALERT_INTENT,
          requiresContentPreview: false,
          payload: { kpi_id: k.id, period: r.period, adverse_bps: st.adverseBps },
          taint: 'internal',
        });
        await this.audit(actor, 'strategy.kpi.alert', { kpi_id: k.id, period: r.period, intent_id: intentId });
        n += 1;
      }
    }
    return n;
  }
}
