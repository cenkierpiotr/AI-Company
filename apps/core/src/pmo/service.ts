import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { isDate, type Actor, type ProjectDirectory, type ProjectRef } from '../table-kit/table.js';
import type { KbPort } from './ports.js';
import type { PmoStore } from './store.js';
import {
  COMM_CADENCES,
  COMM_CHANNELS,
  IMPACT_LEVELS,
  PMO_CHANGE_ANALYST_ID,
  PMO_CHANGE_INTENT,
  PMO_LESSON_INTENT,
  PMO_RETRO_AGENT_ID,
  RETRO_KINDS,
  RISK_CATEGORIES,
  STAKEHOLDER_ROLES,
  engagementStrategy,
  riskLevel,
  type ChangeRequest,
  type CommCadence,
  type CommChannel,
  type CommItem,
  type ImpactLevel,
  type Lesson,
  type Retro,
  type RetroItem,
  type RetroItemKind,
  type Risk,
  type RiskCategory,
  type RiskLevel,
  type Stakeholder,
  type StakeholderRole,
} from './types.js';

export type PmoErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class PmoError extends Error {
  constructor(
    readonly code: PmoErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PmoError';
  }
}
export type PmoActor = Actor;

export interface PmoServiceDeps {
  clock: Clock;
  store: PmoStore;
  projects: ProjectDirectory;
  kb: KbPort;
  inbox: InboxSink;
  audit: AuditSink;
  newId?: () => string;
}

const text = (v: string, max: number, what: string): string => {
  const t = (v ?? '').trim();
  if (t.length < 1 || t.length > max) throw new PmoError('INVALID', `${what}: 1-${String(max)} znakow.`);
  return t;
};
const scale = (n: number, what: string): number => {
  if (!Number.isInteger(n) || n < 1 || n > 5) throw new PmoError('INVALID', `${what}: liczba calkowita 1-5.`);
  return n;
};
const IMPACT_ORDER: Record<ImpactLevel, number> = { none: 0, low: 1, medium: 2, high: 3 };

/** Ryzyka, interesariusze, zmiany i lekcje projektu. Decyzje (akceptacja ryzyka, zmiana, lekcja) tylko czlowiek. */
export class PmoService {
  private readonly id: () => string;
  constructor(private readonly d: PmoServiceDeps) {
    this.id = d.newId ?? randomUUID;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }
  private async audit(actor: PmoActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }
  private requireHuman(actor: PmoActor, what: string): void {
    if (actor.kind !== 'human') throw new PmoError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }
  private async project(id: string): Promise<ProjectRef> {
    const p = id ? await this.d.projects.get(id) : undefined;
    if (!p) throw new PmoError('NOT_FOUND', 'Nie znaleziono projektu.');
    return p;
  }

  // ---------- Ryzyka (T05) ----------

  async registerRisk(input: { projectId: string; title: string; category: RiskCategory; probability: number; impact: number; ownerRef?: string }, actor: PmoActor): Promise<{ risk: Risk; created: boolean }> {
    if (!RISK_CATEGORIES.includes(input.category)) throw new PmoError('INVALID', 'Nieznana kategoria ryzyka.');
    const title = text(input.title, 200, 'Tytul ryzyka');
    const probability = scale(input.probability, 'Prawdopodobienstwo');
    const impact = scale(input.impact, 'Wplyw');
    const p = await this.project(input.projectId);
    const now = this.nowIso();
    const res = await this.d.store.risks.insert({
      id: this.id(),
      projectId: p.id,
      projectTitle: p.title,
      title,
      category: input.category,
      probability,
      impact,
      score: probability * impact,
      status: 'open',
      mitigation: null,
      ownerRef: input.ownerRef ?? null,
      decidedBy: null,
      createdAt: now,
      updatedAt: now,
    });
    if (res.created) await this.audit(actor, 'pmo.risk.registered', { risk_id: res.row.id, project_id: p.id, score: res.row.score });
    return { risk: res.row, created: res.created };
  }

  private async mustRisk(id: string): Promise<Risk> {
    const r = await this.d.store.risks.get(id);
    if (!r) throw new PmoError('NOT_FOUND', 'Nie znaleziono ryzyka.');
    return r;
  }
  private assertRiskActive(r: Risk): void {
    if (r.status === 'accepted' || r.status === 'closed') throw new PmoError('CONFLICT', 'Ryzyko zaakceptowane lub zamkniete.');
  }

  /** Ponowna ocena (agent lub czlowiek); nie dotyczy ryzyk zaakceptowanych i zamknietych. */
  async reassessRisk(id: string, probability: number, impact: number, actor: PmoActor): Promise<Risk> {
    const r = await this.mustRisk(id);
    this.assertRiskActive(r);
    const pr = scale(probability, 'Prawdopodobienstwo');
    const im = scale(impact, 'Wplyw');
    const next = await this.d.store.risks.update(id, { probability: pr, impact: im, score: pr * im, updatedAt: this.nowIso() });
    await this.audit(actor, 'pmo.risk.reassessed', { risk_id: id, score: pr * im });
    return next ?? r;
  }

  /** Plan reakcji: ryzyko przechodzi w mitigating; agent moze to zaproponowac i zapisac. */
  async setMitigation(id: string, mitigation: string, actor: PmoActor, ownerRef?: string): Promise<Risk> {
    const r = await this.mustRisk(id);
    this.assertRiskActive(r);
    const m = text(mitigation, 1000, 'Plan reakcji');
    const next = await this.d.store.risks.update(id, { mitigation: m, status: 'mitigating', ownerRef: ownerRef ?? r.ownerRef, updatedAt: this.nowIso() });
    await this.audit(actor, 'pmo.risk.mitigation_set', { risk_id: id });
    return next ?? r;
  }

  /** Akceptacja ryzyka (zostaje, bez dzialan) wylacznie przez czlowieka. */
  async acceptRisk(id: string, actor: PmoActor): Promise<Risk> {
    this.requireHuman(actor, 'Akceptacja ryzyka');
    const r = await this.mustRisk(id);
    this.assertRiskActive(r);
    const next = await this.d.store.risks.update(id, { status: 'accepted', decidedBy: actor.id, updatedAt: this.nowIso() });
    await this.audit(actor, 'pmo.risk.accepted', { risk_id: id });
    return next ?? r;
  }

  async closeRisk(id: string, actor: PmoActor): Promise<Risk> {
    this.requireHuman(actor, 'Zamkniecie ryzyka');
    const r = await this.mustRisk(id);
    if (r.status === 'closed') throw new PmoError('CONFLICT', 'Ryzyko juz zamkniete.');
    const next = await this.d.store.risks.update(id, { status: 'closed', decidedBy: actor.id, updatedAt: this.nowIso() });
    await this.audit(actor, 'pmo.risk.closed', { risk_id: id });
    return next ?? r;
  }

  /** Mapa ryzyk: liczby per poziom (bez zamknietych) oraz najwyzsze pozycje. */
  async riskSummary(projectId: string): Promise<{ counts: Record<RiskLevel, number>; top: Risk[] }> {
    await this.project(projectId);
    const all = (await this.d.store.risks.list({ projectId })).filter((r) => r.status !== 'closed');
    const counts: Record<RiskLevel, number> = { low: 0, medium: 0, high: 0 };
    for (const r of all) counts[riskLevel(r.score)] += 1;
    return { counts, top: [...all].sort((a, b) => b.score - a.score).slice(0, 5) };
  }

  // ---------- Interesariusze i plan komunikacji (T05) ----------

  async addStakeholder(input: { projectId: string; personRef: string; role: StakeholderRole; influence: number; interest: number }, actor: PmoActor): Promise<{ stakeholder: Stakeholder; created: boolean }> {
    if (!STAKEHOLDER_ROLES.includes(input.role)) throw new PmoError('INVALID', 'Nieznana rola interesariusza.');
    if (!input.personRef) throw new PmoError('INVALID', 'Brak odnosnika do osoby.');
    const influence = scale(input.influence, 'Wplyw interesariusza');
    const interest = scale(input.interest, 'Zainteresowanie');
    const p = await this.project(input.projectId);
    const res = await this.d.store.stakeholders.insert({ id: this.id(), projectId: p.id, personRef: input.personRef, role: input.role, influence, interest, createdAt: this.nowIso() });
    if (res.created) await this.audit(actor, 'pmo.stakeholder.added', { stakeholder_id: res.row.id, project_id: p.id, strategy: engagementStrategy(influence, interest) });
    return { stakeholder: res.row, created: res.created };
  }

  async stakeholderMatrix(projectId: string): Promise<{ stakeholder: Stakeholder; strategy: ReturnType<typeof engagementStrategy> }[]> {
    await this.project(projectId);
    return (await this.d.store.stakeholders.list({ projectId })).map((s) => ({ stakeholder: s, strategy: engagementStrategy(s.influence, s.interest) }));
  }

  /** Szkic planu komunikacji z macierzy interesariuszy; idempotentny, nic nie jest wysylane. */
  async draftCommPlan(projectId: string, actor: PmoActor): Promise<{ created: number; items: CommItem[] }> {
    await this.project(projectId);
    const defaults: Record<ReturnType<typeof engagementStrategy>, { channel: CommChannel; cadence: CommCadence }> = {
      manage_closely: { channel: 'meeting', cadence: 'weekly' },
      keep_satisfied: { channel: 'report', cadence: 'biweekly' },
      keep_informed: { channel: 'email', cadence: 'monthly' },
      monitor: { channel: 'report', cadence: 'milestone' },
    };
    let created = 0;
    for (const s of await this.d.store.stakeholders.list({ projectId })) {
      const dflt = defaults[engagementStrategy(s.influence, s.interest)];
      const res = await this.d.store.comm.insert({ id: this.id(), projectId, stakeholderId: s.id, topic: 'Status projektu', channel: dflt.channel, cadence: dflt.cadence, status: 'draft', approvedBy: null, createdAt: this.nowIso(), approvedAt: null });
      if (res.created) created += 1;
    }
    if (created > 0) await this.audit(actor, 'pmo.comm_plan.drafted', { project_id: projectId, created });
    return { created, items: await this.d.store.comm.list({ projectId }) };
  }

  async addCommItem(input: { stakeholderId: string; topic: string; channel: CommChannel; cadence: CommCadence }, actor: PmoActor): Promise<{ item: CommItem; created: boolean }> {
    if (!COMM_CHANNELS.includes(input.channel)) throw new PmoError('INVALID', 'Nieznany kanal komunikacji.');
    if (!COMM_CADENCES.includes(input.cadence)) throw new PmoError('INVALID', 'Nieznana czestotliwosc.');
    const topic = text(input.topic, 200, 'Temat');
    const s = await this.d.store.stakeholders.get(input.stakeholderId);
    if (!s) throw new PmoError('NOT_FOUND', 'Nie znaleziono interesariusza.');
    const res = await this.d.store.comm.insert({ id: this.id(), projectId: s.projectId, stakeholderId: s.id, topic, channel: input.channel, cadence: input.cadence, status: 'draft', approvedBy: null, createdAt: this.nowIso(), approvedAt: null });
    if (res.created) await this.audit(actor, 'pmo.comm_item.added', { item_id: res.row.id });
    return { item: res.row, created: res.created };
  }

  /** Zatwierdzenie pozycji planu komunikacji: tylko czlowiek; idempotentne. */
  async approveCommItem(id: string, actor: PmoActor): Promise<CommItem> {
    this.requireHuman(actor, 'Zatwierdzenie planu komunikacji');
    const it = await this.d.store.comm.get(id);
    if (!it) throw new PmoError('NOT_FOUND', 'Nie znaleziono pozycji planu.');
    if (it.status === 'approved') return it;
    const next = await this.d.store.comm.update(id, { status: 'approved', approvedBy: actor.id, approvedAt: this.nowIso() });
    await this.audit(actor, 'pmo.comm_item.approved', { item_id: id });
    return next ?? it;
  }

  /** RODO: usuwa interesariusza, jego pozycje planu i zeruje odnosnik wlasciciela ryzyk. */
  async eraseSubject(personRef: string, actor: PmoActor): Promise<{ stakeholders: number; commItems: number; risksCleared: number }> {
    this.requireHuman(actor, 'Usuniecie danych osoby');
    if (!personRef) throw new PmoError('INVALID', 'Brak odnosnika do osoby.');
    let commItems = 0;
    const hs = await this.d.store.stakeholders.list({ personRef });
    for (const s of hs) commItems += await this.d.store.comm.remove({ stakeholderId: s.id });
    const stakeholders = await this.d.store.stakeholders.remove({ personRef });
    let risksCleared = 0;
    for (const r of await this.d.store.risks.list({ ownerRef: personRef })) {
      await this.d.store.risks.update(r.id, { ownerRef: null, updatedAt: this.nowIso() });
      risksCleared += 1;
    }
    await this.audit(actor, 'pmo.subject.erased', { stakeholders, comm_items: commItems, risks_cleared: risksCleared });
    return { stakeholders, commItems, risksCleared };
  }

  // ---------- Change requests (T06) ----------

  async submitChange(input: { projectId: string; title: string; description: string }, actor: PmoActor): Promise<{ change: ChangeRequest; created: boolean }> {
    const title = text(input.title, 200, 'Tytul zmiany');
    const description = text(input.description, 2000, 'Opis zmiany');
    const p = await this.project(input.projectId);
    const res = await this.d.store.changes.insert({
      id: this.id(),
      projectId: p.id,
      projectTitle: p.title,
      title,
      description,
      status: 'submitted',
      impactSchedule: null,
      impactScope: null,
      impactBudget: null,
      impactRisk: null,
      impactOverall: null,
      analysis: null,
      requestedBy: actor.id,
      analyzedBy: null,
      decidedBy: null,
      createdAt: this.nowIso(),
      analyzedAt: null,
      decidedAt: null,
    });
    if (res.created) await this.audit(actor, 'pmo.change.submitted', { change_id: res.row.id, project_id: p.id });
    return { change: res.row, created: res.created };
  }

  /** Analiza wplywu (change-analyst): zapisuje poziomy i kieruje wniosek do decyzji czlowieka przez inbox. Bez zmiany statusu na decyzje. */
  async analyzeChange(id: string, impact: { schedule: ImpactLevel; scope: ImpactLevel; budget: ImpactLevel; risk: ImpactLevel }, analysis: string, actor: PmoActor): Promise<ChangeRequest> {
    const c = await this.d.store.changes.get(id);
    if (!c) throw new PmoError('NOT_FOUND', 'Nie znaleziono wniosku o zmiane.');
    if (c.status !== 'submitted') throw new PmoError('CONFLICT', 'Wniosek jest juz przeanalizowany lub rozstrzygniety.');
    for (const v of Object.values(impact)) if (!IMPACT_LEVELS.includes(v)) throw new PmoError('INVALID', 'Nieznany poziom wplywu.');
    const a = text(analysis, 2000, 'Analiza');
    const overall = Object.values(impact).reduce<ImpactLevel>((m, v) => (IMPACT_ORDER[v] > IMPACT_ORDER[m] ? v : m), 'none');
    const next = await this.d.store.changes.update(id, {
      status: 'analyzed',
      impactSchedule: impact.schedule,
      impactScope: impact.scope,
      impactBudget: impact.budget,
      impactRisk: impact.risk,
      impactOverall: overall,
      analysis: a,
      analyzedBy: actor.id,
      analyzedAt: this.nowIso(),
    });
    await this.d.inbox.enqueue({
      intentId: c.id,
      agentId: actor.kind === 'agent' ? actor.id : PMO_CHANGE_ANALYST_ID,
      type: PMO_CHANGE_INTENT,
      requiresContentPreview: true,
      payload: { changeId: c.id, projectId: c.projectId, title: c.title, overall },
    });
    await this.audit(actor, 'pmo.change.analyzed', { change_id: id, overall });
    return next ?? c;
  }

  /** Decyzja o zmianie: tylko czlowiek i tylko po analizie. */
  async decideChange(id: string, approve: boolean, actor: PmoActor): Promise<ChangeRequest> {
    this.requireHuman(actor, 'Decyzja o zmianie');
    const c = await this.d.store.changes.get(id);
    if (!c) throw new PmoError('NOT_FOUND', 'Nie znaleziono wniosku o zmiane.');
    if (c.status !== 'analyzed') throw new PmoError('CONFLICT', c.status === 'submitted' ? 'Najpierw analiza wplywu.' : 'Wniosek juz rozstrzygniety.');
    const next = await this.d.store.changes.update(id, { status: approve ? 'approved' : 'rejected', decidedBy: actor.id, decidedAt: this.nowIso() });
    await this.audit(actor, approve ? 'pmo.change.approved' : 'pmo.change.rejected', { change_id: id });
    return next ?? c;
  }

  // ---------- Retrospektywa i lekcje (T08) ----------

  async openRetro(projectId: string, heldOn: string, actor: PmoActor): Promise<{ retro: Retro; created: boolean }> {
    if (!isDate(heldOn)) throw new PmoError('INVALID', 'Data retrospektywy: RRRR-MM-DD.');
    const p = await this.project(projectId);
    const res = await this.d.store.retros.insert({ id: this.id(), projectId: p.id, projectTitle: p.title, heldOn, status: 'open', closedBy: null, createdAt: this.nowIso() });
    if (res.created) await this.audit(actor, 'pmo.retro.opened', { retro_id: res.row.id });
    return { retro: res.row, created: res.created };
  }

  private async openRetroById(id: string): Promise<Retro> {
    const r = await this.d.store.retros.get(id);
    if (!r) throw new PmoError('NOT_FOUND', 'Nie znaleziono retrospektywy.');
    return r;
  }

  async addRetroItem(retroId: string, kind: RetroItemKind, body: string, actor: PmoActor): Promise<{ item: RetroItem; created: boolean }> {
    if (!RETRO_KINDS.includes(kind)) throw new PmoError('INVALID', 'Nieznany rodzaj wpisu.');
    const b = text(body, 1000, 'Wpis');
    const r = await this.openRetroById(retroId);
    if (r.status === 'closed') throw new PmoError('CONFLICT', 'Retrospektywa zamknieta.');
    const res = await this.d.store.retroItems.insert({ id: this.id(), retroId, kind, body: b, createdAt: this.nowIso() });
    if (res.created) await this.audit(actor, 'pmo.retro.item_added', { retro_id: retroId, kind });
    return { item: res.row, created: res.created };
  }

  /** Zamkniecie retrospektywy (czlowiek); wymaga co najmniej jednego wpisu. */
  async closeRetro(retroId: string, actor: PmoActor): Promise<Retro> {
    this.requireHuman(actor, 'Zamkniecie retrospektywy');
    const r = await this.openRetroById(retroId);
    if (r.status === 'closed') return r;
    if ((await this.d.store.retroItems.list({ retroId })).length === 0) throw new PmoError('CONFLICT', 'Retrospektywa bez wpisow.');
    const next = await this.d.store.retros.update(retroId, { status: 'closed', closedBy: actor.id });
    await this.audit(actor, 'pmo.retro.closed', { retro_id: retroId });
    return next ?? r;
  }

  /** Propozycja lekcji (agent lub czlowiek) jako szkic; do kb dopiero po zatwierdzeniu. */
  async proposeLesson(retroId: string, title: string, body: string, actor: PmoActor): Promise<{ lesson: Lesson; created: boolean }> {
    const t = text(title, 200, 'Tytul lekcji');
    const b = text(body, 4000, 'Tresc lekcji');
    const r = await this.openRetroById(retroId);
    const res = await this.d.store.lessons.insert({ id: this.id(), projectId: r.projectId, retroId, title: t, body: b, status: 'draft', decidedBy: null, kbRef: null, createdAt: this.nowIso() });
    if (res.created) {
      await this.d.inbox.enqueue({ intentId: res.row.id, agentId: actor.kind === 'agent' ? actor.id : PMO_RETRO_AGENT_ID, type: PMO_LESSON_INTENT, requiresContentPreview: true, payload: { lessonId: res.row.id, title: t } });
      await this.audit(actor, 'pmo.lesson.proposed', { lesson_id: res.row.id });
    }
    return { lesson: res.row, created: res.created };
  }

  /** Zatwierdzenie lub odrzucenie lekcji: tylko czlowiek, tylko szkic. */
  async decideLesson(id: string, approve: boolean, actor: PmoActor): Promise<Lesson> {
    this.requireHuman(actor, 'Decyzja o lekcji');
    const l = await this.d.store.lessons.get(id);
    if (!l) throw new PmoError('NOT_FOUND', 'Nie znaleziono lekcji.');
    if (l.status !== 'draft') throw new PmoError('CONFLICT', 'Lekcja juz rozstrzygnieta.');
    const next = await this.d.store.lessons.update(id, { status: approve ? 'approved' : 'rejected', decidedBy: actor.id });
    await this.audit(actor, approve ? 'pmo.lesson.approved' : 'pmo.lesson.rejected', { lesson_id: id });
    return next ?? l;
  }

  /** Publikacja zatwierdzonej lekcji do kb; idempotentna (druga publikacja zwraca ten sam kbRef). Szkic i odrzucona nie wychodza. */
  async publishLesson(id: string, actor: PmoActor): Promise<Lesson> {
    const l = await this.d.store.lessons.get(id);
    if (!l) throw new PmoError('NOT_FOUND', 'Nie znaleziono lekcji.');
    if (l.status === 'published') return l;
    if (l.status !== 'approved') throw new PmoError('CONFLICT', 'Lekcja nie jest zatwierdzona przez czlowieka.');
    const { kbRef } = await this.d.kb.publishLesson({ lessonId: l.id, projectId: l.projectId, title: l.title, body: l.body });
    const next = await this.d.store.lessons.update(id, { status: 'published', kbRef });
    await this.audit(actor, 'pmo.lesson.published', { lesson_id: id });
    return next ?? l;
  }
}
