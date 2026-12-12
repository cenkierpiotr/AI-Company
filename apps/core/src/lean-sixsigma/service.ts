import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { isDate, type Actor } from '../table-kit/table.js';
import type { KbPort } from './ports.js';
import { improvementPct, mean, pareto } from './stats.js';
import type { LeanSixsigmaStore } from './store.js';
import {
  CAUSE_KINDS,
  LEAN_DMAIC_ANALYST_ID,
  LEAN_GATE_INTENT,
  LeanSixsigmaError,
  MEASUREMENT_STAGES,
  METRIC_DIRECTIONS,
  nextPhase,
  type Benefit,
  type Cause,
  type CauseKind,
  type Gate,
  type LeanProject,
  type Measurement,
  type MeasurementStage,
  type Metric,
  type MetricDirection,
  type ParetoRow,
} from './types.js';

export { LeanSixsigmaError } from './types.js';
export type LeanSixsigmaActor = Actor;

export interface LeanSixsigmaServiceDeps {
  clock: Clock;
  store: LeanSixsigmaStore;
  kb: KbPort;
  inbox: InboxSink;
  audit: AuditSink;
  newId?: () => string;
}

const text = (v: string, max: number, what: string): string => {
  const t = (v ?? '').trim();
  if (t.length < 1 || t.length > max) throw new LeanSixsigmaError('INVALID', `${what}: 1-${String(max)} znakow.`);
  return t;
};
const optText = (v: string | undefined | null, max: number, what: string): string | null => (v === undefined || v === null || v.trim() === '' ? null : text(v, max, what));
const num = (n: number | null | undefined, what: string): number | null => {
  if (n === null || n === undefined) return null;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new LeanSixsigmaError('INVALID', `${what}: wymagana liczba skonczona.`);
  return n;
};

export interface MetricReport {
  metric: Metric;
  beforeMean: number | null;
  afterMean: number | null;
  controlMean: number | null;
  /** Poprawa baseline -> srednia 'after' w procentach; null gdy brak danych lub baseline = 0. */
  improvementPct: number | null;
}

/** Projekty DMAIC, wskazniki, pomiary, przyczyny. Przejscie bramki i potwierdzenie korzysci tylko czlowiek; agent proponuje. */
export class LeanSixsigmaService {
  private readonly id: () => string;
  constructor(private readonly d: LeanSixsigmaServiceDeps) {
    this.id = d.newId ?? randomUUID;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }
  private async audit(actor: LeanSixsigmaActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }
  private requireHuman(actor: LeanSixsigmaActor, what: string): void {
    if (actor.kind !== 'human') throw new LeanSixsigmaError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }
  private async mustProject(id: string): Promise<LeanProject> {
    const p = id ? await this.d.store.projects.get(id) : undefined;
    if (!p) throw new LeanSixsigmaError('NOT_FOUND', 'Nie znaleziono projektu.');
    return p;
  }
  private async openProject(id: string): Promise<LeanProject> {
    const p = await this.mustProject(id);
    if (p.phase === 'closed') throw new LeanSixsigmaError('CONFLICT', 'Projekt zamkniety.');
    return p;
  }

  // ---------- Projekt ----------

  async createProject(
    input: { title: string; problem?: string; goal?: string; sponsorRef?: string; blackBeltRef?: string },
    actor: LeanSixsigmaActor,
  ): Promise<{ project: LeanProject; created: boolean }> {
    const now = this.nowIso();
    const res = await this.d.store.projects.insert({
      id: this.id(),
      title: text(input.title, 200, 'Tytul projektu'),
      problem: optText(input.problem, 2000, 'Problem'),
      goal: optText(input.goal, 2000, 'Cel'),
      sponsorRef: input.sponsorRef ?? null,
      blackBeltRef: input.blackBeltRef ?? null,
      phase: 'define',
      kbRef: null,
      createdAt: now,
      updatedAt: now,
    });
    if (res.created) await this.audit(actor, 'lean_sixsigma.project.created', { project_id: res.row.id });
    return { project: res.row, created: res.created };
  }

  /** Uzupelnienie karty projektu (faza define): problem, cel, sponsor, black belt. */
  async updateCharter(id: string, input: { problem?: string; goal?: string; sponsorRef?: string; blackBeltRef?: string }, actor: LeanSixsigmaActor): Promise<LeanProject> {
    const p = await this.openProject(id);
    const next = await this.d.store.projects.update(id, {
      problem: input.problem === undefined ? undefined : text(input.problem, 2000, 'Problem'),
      goal: input.goal === undefined ? undefined : text(input.goal, 2000, 'Cel'),
      sponsorRef: input.sponsorRef,
      blackBeltRef: input.blackBeltRef,
      updatedAt: this.nowIso(),
    });
    await this.audit(actor, 'lean_sixsigma.project.charter_updated', { project_id: id });
    return next ?? p;
  }

  // ---------- Wskazniki i pomiary ----------

  async addMetric(
    input: { projectId: string; name: string; unit: string; baseline?: number | null; target?: number | null; direction: MetricDirection },
    actor: LeanSixsigmaActor,
  ): Promise<{ metric: Metric; created: boolean }> {
    if (!METRIC_DIRECTIONS.includes(input.direction)) throw new LeanSixsigmaError('INVALID', 'Nieznany kierunek wskaznika.');
    const p = await this.openProject(input.projectId);
    const res = await this.d.store.metrics.insert({
      id: this.id(),
      projectId: p.id,
      name: text(input.name, 200, 'Nazwa wskaznika'),
      unit: text(input.unit, 50, 'Jednostka'),
      baseline: num(input.baseline, 'Baseline'),
      target: num(input.target, 'Cel wskaznika'),
      direction: input.direction,
      createdAt: this.nowIso(),
    });
    if (res.created) await this.audit(actor, 'lean_sixsigma.metric.added', { metric_id: res.row.id, project_id: p.id });
    return { metric: res.row, created: res.created };
  }

  async setBaseline(metricId: string, baseline: number, actor: LeanSixsigmaActor): Promise<Metric> {
    const m = await this.d.store.metrics.get(metricId);
    if (!m) throw new LeanSixsigmaError('NOT_FOUND', 'Nie znaleziono wskaznika.');
    await this.openProject(m.projectId);
    const next = await this.d.store.metrics.update(metricId, { baseline: num(baseline, 'Baseline') ?? undefined });
    await this.audit(actor, 'lean_sixsigma.metric.baseline_set', { metric_id: metricId });
    return next ?? m;
  }

  async recordMeasurement(
    input: { metricId: string; stage: MeasurementStage; value: number; measuredOn: string },
    actor: LeanSixsigmaActor,
  ): Promise<{ measurement: Measurement; created: boolean }> {
    if (!MEASUREMENT_STAGES.includes(input.stage)) throw new LeanSixsigmaError('INVALID', 'Nieznany etap pomiaru.');
    if (!isDate(input.measuredOn)) throw new LeanSixsigmaError('INVALID', 'Data pomiaru: RRRR-MM-DD.');
    const value = num(input.value, 'Wartosc');
    if (value === null) throw new LeanSixsigmaError('INVALID', 'Wartosc: wymagana liczba skonczona.');
    const m = await this.d.store.metrics.get(input.metricId);
    if (!m) throw new LeanSixsigmaError('NOT_FOUND', 'Nie znaleziono wskaznika.');
    await this.openProject(m.projectId);
    const res = await this.d.store.measurements.insert({ id: this.id(), metricId: m.id, projectId: m.projectId, stage: input.stage, value, measuredOn: input.measuredOn, createdAt: this.nowIso() });
    if (res.created) await this.audit(actor, 'lean_sixsigma.measurement.recorded', { metric_id: m.id, stage: input.stage });
    return { measurement: res.row, created: res.created };
  }

  /** Raport wskaznikow projektu: srednie per etap i poprawa baseline -> after. */
  async metricReport(projectId: string): Promise<MetricReport[]> {
    await this.mustProject(projectId);
    const out: MetricReport[] = [];
    for (const metric of await this.d.store.metrics.list({ projectId })) {
      const ms = await this.d.store.measurements.list({ metricId: metric.id });
      const avg = (stage: MeasurementStage): number | null => {
        const v = ms.filter((x) => x.stage === stage).map((x) => x.value);
        return v.length > 0 ? mean(v) : null;
      };
      const afterMean = avg('after');
      const base = metric.baseline;
      out.push({
        metric,
        beforeMean: avg('before'),
        afterMean,
        controlMean: avg('control'),
        improvementPct: base !== null && base !== 0 && afterMean !== null ? improvementPct(base, afterMean, metric.direction) : null,
      });
    }
    return out;
  }

  // ---------- Analiza przyczyn ----------

  async addCause(
    input: { projectId: string; kind: CauseKind; cause: string; frequency?: number; whyLevel?: number },
    actor: LeanSixsigmaActor,
  ): Promise<{ cause: Cause; created: boolean }> {
    if (!CAUSE_KINDS.includes(input.kind)) throw new LeanSixsigmaError('INVALID', 'Nieznany rodzaj analizy.');
    const frequency = input.frequency ?? 0;
    if (!Number.isInteger(frequency) || frequency < 0) throw new LeanSixsigmaError('INVALID', 'Czestosc: liczba calkowita >= 0.');
    let whyLevel: number | null = null;
    if (input.kind === 'why5') {
      whyLevel = input.whyLevel ?? 1;
      if (!Number.isInteger(whyLevel) || whyLevel < 1 || whyLevel > 5) throw new LeanSixsigmaError('INVALID', 'Poziom 5 Why: 1-5.');
    }
    const p = await this.openProject(input.projectId);
    const res = await this.d.store.causes.insert({ id: this.id(), projectId: p.id, kind: input.kind, cause: text(input.cause, 500, 'Przyczyna'), frequency, whyLevel, isRoot: false, createdAt: this.nowIso() });
    if (res.created) await this.audit(actor, 'lean_sixsigma.cause.added', { cause_id: res.row.id, kind: input.kind });
    return { cause: res.row, created: res.created };
  }

  async markRootCause(causeId: string, isRoot: boolean, actor: LeanSixsigmaActor): Promise<Cause> {
    const c = await this.d.store.causes.get(causeId);
    if (!c) throw new LeanSixsigmaError('NOT_FOUND', 'Nie znaleziono przyczyny.');
    await this.openProject(c.projectId);
    const next = await this.d.store.causes.update(causeId, { isRoot });
    await this.audit(actor, 'lean_sixsigma.cause.root_marked', { cause_id: causeId, is_root: isRoot });
    return next ?? c;
  }

  /** Wynik Pareto z wpisow rodzaju 'pareto' projektu. */
  async paretoFor(projectId: string): Promise<ParetoRow[]> {
    await this.mustProject(projectId);
    return pareto((await this.d.store.causes.list({ projectId, kind: 'pareto' })).map((c) => ({ cause: c.cause, frequency: c.frequency })));
  }

  // ---------- Bramki DMAIC ----------

  /** Zwraca powod niespelnienia bramki przy wyjsciu z biezacej fazy albo null. */
  private async gateBlocker(p: LeanProject): Promise<string | null> {
    switch (p.phase) {
      case 'define':
        return p.goal && p.problem ? null : 'Define wymaga celu i problemu.';
      case 'measure':
        return (await this.d.store.metrics.list({ projectId: p.id })).some((m) => m.baseline !== null) ? null : 'Measure wymaga co najmniej jednego wskaznika z baseline.';
      case 'analyze':
        return (await this.d.store.causes.list({ projectId: p.id })).some((c) => c.isRoot) ? null : 'Improve wymaga co najmniej jednej przyczyny zrodlowej.';
      case 'improve':
        return (await this.d.store.measurements.list({ projectId: p.id })).some((m) => m.stage === 'after') ? null : 'Control wymaga wartosci "after".';
      case 'control':
      case 'closed':
        return null;
    }
  }

  /** Propozycja przejscia do nastepnej fazy (agent lub czlowiek): sprawdza bramke i kieruje decyzje do inboxu. Idempotentna. */
  async proposeAdvance(projectId: string, actor: LeanSixsigmaActor): Promise<{ gate: Gate; created: boolean }> {
    const p = await this.openProject(projectId);
    const to = nextPhase(p.phase);
    if (!to) throw new LeanSixsigmaError('CONFLICT', 'Brak nastepnej fazy.');
    const blocker = await this.gateBlocker(p);
    if (blocker) throw new LeanSixsigmaError('CONFLICT', blocker);
    const res = await this.d.store.gates.insert({ id: this.id(), projectId: p.id, fromPhase: p.phase, toPhase: to, status: 'pending', proposedBy: actor.id, decidedBy: null, createdAt: this.nowIso(), decidedAt: null });
    let gate = res.row;
    let fresh = res.created;
    if (!res.created && gate.status === 'rejected') {
      gate = (await this.d.store.gates.update(gate.id, { status: 'pending', proposedBy: actor.id, decidedBy: null, decidedAt: null })) ?? gate;
      fresh = true;
    }
    if (fresh) {
      await this.d.inbox.enqueue({
        intentId: gate.id,
        agentId: actor.kind === 'agent' ? actor.id : LEAN_DMAIC_ANALYST_ID,
        type: LEAN_GATE_INTENT,
        requiresContentPreview: true,
        payload: { gateId: gate.id, projectId: p.id, title: p.title, fromPhase: gate.fromPhase, toPhase: gate.toPhase },
      });
      await this.audit(actor, 'lean_sixsigma.gate.proposed', { gate_id: gate.id, project_id: p.id, to_phase: to });
    }
    return { gate, created: fresh };
  }

  /** Decyzja o bramce: tylko czlowiek; zatwierdzenie ponownie sprawdza warunki i przesuwa faze. */
  async decideGate(gateId: string, approve: boolean, actor: LeanSixsigmaActor): Promise<{ gate: Gate; project: LeanProject }> {
    this.requireHuman(actor, 'Decyzja o bramce');
    const g = await this.d.store.gates.get(gateId);
    if (!g) throw new LeanSixsigmaError('NOT_FOUND', 'Nie znaleziono bramki.');
    if (g.status !== 'pending') throw new LeanSixsigmaError('CONFLICT', 'Bramka juz rozstrzygnieta.');
    const p = await this.mustProject(g.projectId);
    if (p.phase !== g.fromPhase) throw new LeanSixsigmaError('CONFLICT', 'Faza projektu zmieniona od czasu propozycji.');
    const now = this.nowIso();
    if (!approve) {
      const gate = (await this.d.store.gates.update(gateId, { status: 'rejected', decidedBy: actor.id, decidedAt: now })) ?? g;
      await this.audit(actor, 'lean_sixsigma.gate.rejected', { gate_id: gateId });
      return { gate, project: p };
    }
    const blocker = await this.gateBlocker(p);
    if (blocker) throw new LeanSixsigmaError('CONFLICT', blocker);
    const gate = (await this.d.store.gates.update(gateId, { status: 'approved', decidedBy: actor.id, decidedAt: now })) ?? g;
    const project = (await this.d.store.projects.update(p.id, { phase: g.toPhase, updatedAt: now })) ?? p;
    await this.audit(actor, 'lean_sixsigma.gate.approved', { gate_id: gateId, project_id: p.id, to_phase: g.toPhase });
    return { gate, project };
  }

  // ---------- Korzysci i wyniki ----------

  /** Opisowa korzysc w groszach (liczba calkowita); draft, nie jest faktem do czasu potwierdzenia czlowieka. */
  async addBenefit(input: { projectId: string; description: string; amountMinor: number }, actor: LeanSixsigmaActor): Promise<{ benefit: Benefit; created: boolean }> {
    if (!Number.isInteger(input.amountMinor) || input.amountMinor < 0) throw new LeanSixsigmaError('INVALID', 'Kwota w groszach: liczba calkowita >= 0.');
    const p = await this.mustProject(input.projectId);
    const res = await this.d.store.benefits.insert({ id: this.id(), projectId: p.id, description: text(input.description, 1000, 'Opis korzysci'), amountMinor: input.amountMinor, status: 'draft', confirmedBy: null, createdAt: this.nowIso() });
    if (res.created) await this.audit(actor, 'lean_sixsigma.benefit.drafted', { benefit_id: res.row.id });
    return { benefit: res.row, created: res.created };
  }

  async confirmBenefit(id: string, actor: LeanSixsigmaActor): Promise<Benefit> {
    this.requireHuman(actor, 'Potwierdzenie korzysci');
    const b = await this.d.store.benefits.get(id);
    if (!b) throw new LeanSixsigmaError('NOT_FOUND', 'Nie znaleziono korzysci.');
    if (b.status === 'confirmed') return b;
    const next = await this.d.store.benefits.update(id, { status: 'confirmed', confirmedBy: actor.id });
    await this.audit(actor, 'lean_sixsigma.benefit.confirmed', { benefit_id: id });
    return next ?? b;
  }

  /** Publikacja wynikow zamknietego projektu do kb; tylko potwierdzone korzysci; idempotentna. */
  async publishResults(projectId: string, actor: LeanSixsigmaActor): Promise<LeanProject> {
    const p = await this.mustProject(projectId);
    if (p.kbRef) return p;
    if (p.phase !== 'closed') throw new LeanSixsigmaError('CONFLICT', 'Wyniki tylko po zamknieciu projektu.');
    const report = await this.metricReport(projectId);
    const confirmed = (await this.d.store.benefits.list({ projectId })).filter((b) => b.status === 'confirmed');
    const lines = [
      ...report.map((r) => `${r.metric.name}: baseline ${String(r.metric.baseline)} ${r.metric.unit}, po poprawie ${String(r.afterMean)}, poprawa ${String(r.improvementPct)}%`),
      ...confirmed.map((b) => `Korzysc (potwierdzona): ${b.description}, ${String(b.amountMinor)} gr`),
    ];
    const { kbRef } = await this.d.kb.publishResults({ projectId, title: p.title, summary: lines.join('\n') });
    const next = await this.d.store.projects.update(projectId, { kbRef, updatedAt: this.nowIso() });
    await this.audit(actor, 'lean_sixsigma.results.published', { project_id: projectId });
    return next ?? p;
  }
}
