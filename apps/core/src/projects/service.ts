import { randomUUID } from 'node:crypto';
import { sha256Hex, type AuditSink, type Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { InvoicingPort, LedgerPort } from './ports.js';
import type { ProjectsStore } from './store.js';
import {
  BUDGET_CATEGORIES,
  METHODOLOGIES,
  METHODOLOGY_PHASES,
  PROJECTS_AGENT_ID,
  PROJECT_ACCEPTANCE_INTENT,
  PROJECT_BUDGET_INTENT,
  PROJECT_CHARTER_INTENT,
  PROJECT_GATE_INTENT,
  PROJECT_INVOICE_INTENT,
  PROJECT_OVERRUN_INTENT,
  REJECTION_REASONS,
  RESOURCE_ROLES,
  WBS_STATUSES,
  type Absence,
  type Acceptance,
  type Assignment,
  type BudgetCategory,
  type InvoiceDraft,
  type Methodology,
  type PhaseGate,
  type Milestone,
  type Project,
  type ProjectResource,
  type RejectionReason,
  type ResourceKind,
  type ResourceRole,
  type WbsItem,
  type WbsStatus,
} from './types.js';

export type ProjectsErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT' | 'UNAVAILABLE';
export class ProjectsError extends Error {
  constructor(
    readonly code: ProjectsErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ProjectsError';
  }
}

export interface ProjectsActor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export interface ProjectsServiceDeps {
  clock: Clock;
  store: ProjectsStore;
  inbox: InboxSink;
  audit: AuditSink;
  ledger: LedgerPort;
  invoicing: InvoicingPort;
  newId?: () => string;
}

export interface ScheduledTask {
  id: string;
  code: string;
  name: string;
  /** Przesuniecia w dniach od startu projektu: es/ls = poczatek, ef/lf = koniec (wylacznie). */
  es: number;
  ef: number;
  ls: number;
  lf: number;
  slack: number;
  critical: boolean;
}
export interface Schedule {
  tasks: ScheduledTask[];
  durationDays: number;
  criticalPath: string[];
}

export interface LoadDay {
  date: string;
  resourceId: string;
  load: number;
  capacity: number;
  absent: boolean;
  overloaded: boolean;
}

export interface BudgetReport {
  plannedMinor: number;
  actualMinor: number;
  varianceMinor: number;
  byCategory: Array<{ category: BudgetCategory; plannedMinor: number; actualMinor: number }>;
  overrun: boolean;
}

const DAY = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WBS_CODE_RE = /^[0-9]+(\.[0-9]+)*$/;
const MAX_MINOR = Number.MAX_SAFE_INTEGER;

const validDate = (s: string): boolean => DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const addDays = (date: string, n: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const diffDays = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

/** PMO: projekty, WBS, harmonogram, zasoby, budzet, odbior. Decyzje (karta, bramka, budzet, podpis) tylko czlowiek. */
export class ProjectsService {
  private readonly id: () => string;
  constructor(private readonly d: ProjectsServiceDeps) {
    this.id = d.newId ?? randomUUID;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }
  private today(): string {
    return this.nowIso().slice(0, 10);
  }
  private async audit(actor: ProjectsActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }
  private requireHuman(actor: ProjectsActor, what: string): void {
    if (actor.kind !== 'human') throw new ProjectsError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }
  private async enqueue(actor: ProjectsActor, type: string, payload: Record<string, unknown>): Promise<string> {
    const intentId = this.id();
    await this.d.inbox.enqueue({
      intentId,
      agentId: actor.kind === 'agent' ? actor.id : PROJECTS_AGENT_ID,
      type,
      requiresContentPreview: true,
      payload,
      taint: 'internal',
    });
    return intentId;
  }
  private async mustProject(id: string): Promise<Project> {
    const p = await this.d.store.getProject(id);
    if (!p) throw new ProjectsError('NOT_FOUND', 'Nie znaleziono projektu.');
    return p;
  }
  private async mustOpen(id: string): Promise<Project> {
    const p = await this.mustProject(id);
    if (p.status === 'closed') throw new ProjectsError('CONFLICT', 'Projekt zamkniety.');
    return p;
  }
  private async mustActive(id: string): Promise<Project> {
    const p = await this.mustProject(id);
    if (p.status !== 'active') throw new ProjectsError('CONFLICT', 'Projekt nie jest aktywny.');
    return p;
  }

  // ---------- odczyt: katalog projektow i kamienie milowe ----------

  async listProjects(limit = 100): Promise<Project[]> {
    const n = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 500) : 100;
    return this.d.store.listProjects(n);
  }
  async getProject(id: string): Promise<Project | undefined> {
    return this.d.store.getProject(id);
  }
  async listMilestones(projectId: string): Promise<Milestone[]> {
    await this.mustProject(projectId);
    return (await this.d.store.listMilestones(projectId)).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));
  }
  /** Cykl zycia: projekt, bramki i kamienie milowe w jednym widoku. */
  async lifecycle(projectId: string): Promise<{ project: Project; gates: PhaseGate[]; milestones: Milestone[] }> {
    const project = await this.mustProject(projectId);
    return { project, gates: await this.d.store.listGates(projectId), milestones: await this.listMilestones(projectId) };
  }

  // ---------- T01: projekt, metodyka, bramki, WBS, kamienie milowe ----------

  /** Zalozenie projektu (szkic) z bramkami wg metodyki; ten sam `code` dwa razy zwraca ten sam projekt. */
  async createProject(
    input: { code: string; name: string; methodology: Methodology; startDate: string; sponsorId?: string | null; managerId?: string | null },
    actor: ProjectsActor,
  ): Promise<{ project: Project; created: boolean }> {
    const code = input.code.trim();
    const name = input.name.trim();
    if (code.length < 1 || code.length > 60) throw new ProjectsError('INVALID', 'Kod projektu: 1-60 znakow.');
    if (name.length < 1 || name.length > 200) throw new ProjectsError('INVALID', 'Nazwa projektu: 1-200 znakow.');
    if (!METHODOLOGIES.includes(input.methodology)) throw new ProjectsError('INVALID', 'Nieznana metodyka.');
    if (!validDate(input.startDate)) throw new ProjectsError('INVALID', 'Zla data startu.');
    const res = await this.d.store.insertProject({
      id: this.id(),
      code,
      name,
      methodology: input.methodology,
      status: 'draft',
      currentPhase: null,
      sponsorId: input.sponsorId ?? null,
      managerId: input.managerId ?? null,
      startDate: input.startDate,
      createdAt: this.nowIso(),
      approvedBy: null,
      approvedAt: null,
    });
    if (res.created) {
      await this.d.store.insertGates(METHODOLOGY_PHASES[input.methodology].map((phase) => ({ projectId: res.value.id, phase, status: 'open' as const, decidedBy: null, decidedAt: null })));
      await this.audit(actor, 'projects.project.created', { project_id: res.value.id, methodology: input.methodology });
    }
    return { project: res.value, created: res.created };
  }

  /** Karta projektu do zatwierdzenia: tylko pozycja w inboxie (intent.projects.charter). */
  async proposeCharter(projectId: string, actor: ProjectsActor): Promise<{ intentId: string }> {
    const p = await this.mustProject(projectId);
    if (p.status !== 'draft') throw new ProjectsError('CONFLICT', 'Karta juz zaproponowana lub projekt aktywny.');
    const intentId = await this.enqueue(actor, PROJECT_CHARTER_INTENT, { project_id: p.id, methodology: p.methodology });
    await this.d.store.updateProject(p.id, { status: 'proposed' });
    await this.audit(actor, 'projects.charter.proposed', { project_id: p.id, intent_id: intentId });
    return { intentId };
  }

  /** Zatwierdzenie karty: tylko czlowiek; projekt staje sie aktywny w pierwszej fazie metodyki. */
  async approveCharter(projectId: string, actor: ProjectsActor): Promise<Project> {
    this.requireHuman(actor, 'Zatwierdzenie karty projektu');
    const p = await this.mustProject(projectId);
    if (p.status !== 'proposed') throw new ProjectsError('CONFLICT', 'Brak zaproponowanej karty.');
    const first = METHODOLOGY_PHASES[p.methodology][0] ?? null;
    const next = await this.d.store.updateProject(p.id, { status: 'active', currentPhase: first, approvedBy: actor.id, approvedAt: this.nowIso() });
    await this.audit(actor, 'projects.charter.approved', { project_id: p.id });
    return next ?? p;
  }

  /** Wniosek o przejscie bramki biezacej fazy (inbox). Agent moze zlozyc wniosek, nie przejsc bramki. */
  async requestGate(projectId: string, actor: ProjectsActor): Promise<{ intentId: string }> {
    const p = await this.mustActive(projectId);
    const phase = p.currentPhase;
    if (!phase) throw new ProjectsError('CONFLICT', 'Brak biezacej fazy.');
    const g = await this.d.store.getGate(p.id, phase);
    if (!g || g.status !== 'open') throw new ProjectsError('CONFLICT', 'Bramka nie jest otwarta.');
    const intentId = await this.enqueue(actor, PROJECT_GATE_INTENT, { project_id: p.id, phase });
    await this.d.store.updateGate(p.id, phase, { status: 'review', decidedBy: null, decidedAt: null });
    await this.audit(actor, 'projects.gate.requested', { project_id: p.id, phase });
    return { intentId };
  }

  /** Decyzja bramki: tylko czlowiek. Przejscie wymaga osiagnietych kamieni milowych fazy; ostatnia bramka zamyka projekt. */
  async decideGate(projectId: string, passed: boolean, actor: ProjectsActor): Promise<Project> {
    this.requireHuman(actor, 'Decyzja bramki');
    const p = await this.mustActive(projectId);
    const phase = p.currentPhase;
    if (!phase) throw new ProjectsError('CONFLICT', 'Brak biezacej fazy.');
    const g = await this.d.store.getGate(p.id, phase);
    if (!g || g.status !== 'review') throw new ProjectsError('CONFLICT', 'Bramka nie czeka na decyzje.');
    const now = this.nowIso();
    if (!passed) {
      await this.d.store.updateGate(p.id, phase, { status: 'rejected', decidedBy: actor.id, decidedAt: now });
      await this.audit(actor, 'projects.gate.rejected', { project_id: p.id, phase });
      return p;
    }
    const open = (await this.d.store.listMilestones(p.id)).filter((m) => m.phase === phase && m.reachedAt === null);
    if (open.length > 0) throw new ProjectsError('CONFLICT', 'Fazy nie da sie zamknac: sa nieosiagniete kamienie milowe.');
    await this.d.store.updateGate(p.id, phase, { status: 'passed', decidedBy: actor.id, decidedAt: now });
    const phases = METHODOLOGY_PHASES[p.methodology];
    const next = phases[phases.indexOf(phase) + 1];
    const upd = next ? await this.d.store.updateProject(p.id, { currentPhase: next }) : await this.d.store.updateProject(p.id, { status: 'closed' });
    await this.audit(actor, 'projects.gate.passed', { project_id: p.id, phase });
    return upd ?? p;
  }

  async addWbsItem(
    input: { projectId: string; parentId?: string | null; code: string; name: string; phase: string; durationDays: number },
    actor: ProjectsActor,
  ): Promise<{ item: WbsItem; created: boolean }> {
    const p = await this.mustOpen(input.projectId);
    const name = input.name.trim();
    if (name.length < 1 || name.length > 200) throw new ProjectsError('INVALID', 'Nazwa elementu: 1-200 znakow.');
    if (!WBS_CODE_RE.test(input.code)) throw new ProjectsError('INVALID', 'Kod WBS w formacie 1, 1.1, 2.3.1.');
    if (!Number.isInteger(input.durationDays) || input.durationDays < 1 || input.durationDays > 3650) throw new ProjectsError('INVALID', 'Czas trwania: 1-3650 dni.');
    if (!METHODOLOGY_PHASES[p.methodology].includes(input.phase)) throw new ProjectsError('INVALID', 'Faza spoza metodyki projektu.');
    const parentId = input.parentId ?? null;
    if (parentId !== null) {
      const parent = await this.d.store.getWbs(parentId);
      if (!parent || parent.projectId !== p.id) throw new ProjectsError('NOT_FOUND', 'Nieznany element nadrzedny.');
    }
    const all = await this.d.store.listWbs(p.id);
    const sameCode = all.find((x) => x.code === input.code);
    if (sameCode && !(sameCode.parentId === parentId && sameCode.name === name)) throw new ProjectsError('CONFLICT', 'Kod WBS zajety przez inny element.');
    const res = await this.d.store.insertWbs({ id: this.id(), projectId: p.id, parentId, code: input.code, name, phase: input.phase, durationDays: input.durationDays, status: 'todo', createdAt: this.nowIso() });
    if (res.created) await this.audit(actor, 'projects.wbs.added', { project_id: p.id, wbs_id: res.value.id });
    return { item: res.value, created: res.created };
  }

  async setWbsStatus(wbsId: string, status: WbsStatus, actor: ProjectsActor): Promise<WbsItem> {
    if (!WBS_STATUSES.includes(status)) throw new ProjectsError('INVALID', 'Zly status.');
    const cur = await this.d.store.getWbs(wbsId);
    if (!cur) throw new ProjectsError('NOT_FOUND', 'Nie znaleziono elementu WBS.');
    await this.mustOpen(cur.projectId);
    const next = await this.d.store.updateWbsStatus(wbsId, status);
    await this.audit(actor, 'projects.wbs.status', { wbs_id: wbsId, status });
    return next ?? cur;
  }

  async addMilestone(
    input: { projectId: string; name: string; phase: string; dueDate: string; billingMinor?: number | null },
    actor: ProjectsActor,
  ): Promise<{ milestone: Milestone; created: boolean }> {
    const p = await this.mustOpen(input.projectId);
    const name = input.name.trim();
    if (name.length < 1 || name.length > 200) throw new ProjectsError('INVALID', 'Nazwa kamienia milowego: 1-200 znakow.');
    if (!validDate(input.dueDate)) throw new ProjectsError('INVALID', 'Zly termin.');
    if (!METHODOLOGY_PHASES[p.methodology].includes(input.phase)) throw new ProjectsError('INVALID', 'Faza spoza metodyki projektu.');
    const billing = input.billingMinor ?? null;
    if (billing !== null && (!Number.isInteger(billing) || billing < 1 || billing > MAX_MINOR)) throw new ProjectsError('INVALID', 'Podstawa fakturowania: dodatnia liczba calkowita.');
    const res = await this.d.store.insertMilestone({ id: this.id(), projectId: p.id, name, phase: input.phase, dueDate: input.dueDate, billingMinor: billing, reachedAt: null, reachedBy: null });
    if (res.created) await this.audit(actor, 'projects.milestone.added', { project_id: p.id, milestone_id: res.value.id });
    return { milestone: res.value, created: res.created };
  }

  // ---------- T02: harmonogram i sciezka krytyczna ----------

  /** Zaleznosc FS: odrzuca samozaleznosc, element z innego projektu i cykl. Powtorzenie jest idempotentne. */
  async addDependency(projectId: string, predecessorId: string, successorId: string, lagDays: number, actor: ProjectsActor): Promise<{ created: boolean }> {
    const p = await this.mustOpen(projectId);
    if (predecessorId === successorId) throw new ProjectsError('INVALID', 'Element nie moze zalezec od samego siebie.');
    if (!Number.isInteger(lagDays) || lagDays < 0 || lagDays > 365) throw new ProjectsError('INVALID', 'Opoznienie: 0-365 dni.');
    const a = await this.d.store.getWbs(predecessorId);
    const b = await this.d.store.getWbs(successorId);
    if (!a || !b || a.projectId !== p.id || b.projectId !== p.id) throw new ProjectsError('NOT_FOUND', 'Elementy musza nalezec do projektu.');
    const deps = await this.d.store.listDependencies(p.id);
    if (deps.some((x) => x.predecessorId === predecessorId && x.successorId === successorId)) return { created: false };
    // Cykl: czy z successor da sie dojsc do predecessor.
    const next = new Map<string, string[]>();
    for (const x of deps) next.set(x.predecessorId, [...(next.get(x.predecessorId) ?? []), x.successorId]);
    const seen = new Set<string>();
    const stack = [successorId];
    while (stack.length > 0) {
      const cur = stack.pop() as string;
      if (cur === predecessorId) throw new ProjectsError('CONFLICT', 'Zaleznosc tworzy cykl.');
      if (seen.has(cur)) continue;
      seen.add(cur);
      stack.push(...(next.get(cur) ?? []));
    }
    const res = await this.d.store.insertDependency({ projectId: p.id, predecessorId, successorId, lagDays });
    if (res.created) await this.audit(actor, 'projects.dependency.added', { project_id: p.id });
    return { created: res.created };
  }

  /** CPM na liściach WBS (elementy z potomkami to podsumowania). Pusty projekt = pusty harmonogram. */
  async computeSchedule(projectId: string): Promise<Schedule> {
    await this.mustProject(projectId);
    const all = await this.d.store.listWbs(projectId);
    const parents = new Set(all.map((x) => x.parentId).filter((x): x is string => x !== null));
    const leaves = all.filter((x) => !parents.has(x.id));
    const ids = new Set(leaves.map((x) => x.id));
    const deps = (await this.d.store.listDependencies(projectId)).filter((x) => ids.has(x.predecessorId) && ids.has(x.successorId));
    const preds = new Map<string, Array<{ id: string; lag: number }>>();
    const succs = new Map<string, Array<{ id: string; lag: number }>>();
    for (const x of deps) {
      preds.set(x.successorId, [...(preds.get(x.successorId) ?? []), { id: x.predecessorId, lag: x.lagDays }]);
      succs.set(x.predecessorId, [...(succs.get(x.predecessorId) ?? []), { id: x.successorId, lag: x.lagDays }]);
    }
    // Sortowanie topologiczne (Kahn), deterministyczne po kodzie.
    const byId = new Map(leaves.map((x) => [x.id, x]));
    const indeg = new Map(leaves.map((x) => [x.id, (preds.get(x.id) ?? []).length]));
    const queue = leaves.filter((x) => indeg.get(x.id) === 0).sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));
    const order: WbsItem[] = [];
    while (queue.length > 0) {
      const cur = queue.shift() as WbsItem;
      order.push(cur);
      for (const s of succs.get(cur.id) ?? []) {
        const n = (indeg.get(s.id) ?? 0) - 1;
        indeg.set(s.id, n);
        const item = byId.get(s.id);
        if (n === 0 && item) queue.push(item);
      }
    }
    if (order.length !== leaves.length) throw new ProjectsError('CONFLICT', 'Zaleznosci zawieraja cykl.');
    const es = new Map<string, number>();
    const ef = new Map<string, number>();
    for (const t of order) {
      const start = Math.max(0, ...(preds.get(t.id) ?? []).map((p) => (ef.get(p.id) ?? 0) + p.lag));
      es.set(t.id, start);
      ef.set(t.id, start + t.durationDays);
    }
    const end = Math.max(0, ...[...ef.values()]);
    const lf = new Map<string, number>();
    const ls = new Map<string, number>();
    for (const t of [...order].reverse()) {
      const finish = Math.min(end, ...(succs.get(t.id) ?? []).map((s) => (ls.get(s.id) ?? end) - s.lag));
      lf.set(t.id, finish);
      ls.set(t.id, finish - t.durationDays);
    }
    const tasks: ScheduledTask[] = order.map((t) => {
      const e = es.get(t.id) ?? 0;
      const l = ls.get(t.id) ?? 0;
      return { id: t.id, code: t.code, name: t.name, es: e, ef: ef.get(t.id) ?? 0, ls: l, lf: lf.get(t.id) ?? 0, slack: l - e, critical: l - e === 0 };
    });
    return { tasks, durationDays: end, criticalPath: tasks.filter((t) => t.critical).sort((a, b) => a.es - b.es).map((t) => t.id) };
  }

  /** Daty kalendarzowe zadania (start wlacznie, koniec wylacznie) wg harmonogramu. */
  async taskDates(projectId: string): Promise<Map<string, { start: string; end: string }>> {
    const p = await this.mustProject(projectId);
    const s = await this.computeSchedule(projectId);
    return new Map(s.tasks.map((t) => [t.id, { start: addDays(p.startDate, t.es), end: addDays(p.startDate, t.ef) }]));
  }

  // ---------- T03: zasoby, obciazenie, kalendarz ----------

  async addResource(input: { projectId: string; kind: ResourceKind; refId: string; role: ResourceRole; capacityPerDay: number }, actor: ProjectsActor): Promise<{ resource: ProjectResource; created: boolean }> {
    await this.mustOpen(input.projectId);
    if (input.kind !== 'human' && input.kind !== 'agent') throw new ProjectsError('INVALID', 'Zly rodzaj zasobu.');
    if (!input.refId) throw new ProjectsError('INVALID', 'Brak odnosnika do osoby lub agenta.');
    if (!RESOURCE_ROLES.includes(input.role)) throw new ProjectsError('INVALID', 'Nieznana rola.');
    if (input.kind === 'agent' && input.role !== 'agent') throw new ProjectsError('INVALID', 'Agent ma role "agent".');
    if (input.kind === 'human' && input.role === 'agent') throw new ProjectsError('INVALID', 'Czlowiek nie moze miec roli "agent".');
    if (!Number.isInteger(input.capacityPerDay) || input.capacityPerDay < 1 || input.capacityPerDay > 100) throw new ProjectsError('INVALID', 'Pojemnosc: 1-100.');
    const res = await this.d.store.insertResource({ id: this.id(), projectId: input.projectId, kind: input.kind, refId: input.refId, role: input.role, capacityPerDay: input.capacityPerDay });
    if (res.created) await this.audit(actor, 'projects.resource.added', { project_id: input.projectId, resource_id: res.value.id, kind: input.kind });
    return { resource: res.value, created: res.created };
  }

  async addAbsence(resourceId: string, fromDate: string, toDate: string, actor: ProjectsActor): Promise<{ absence: Absence; created: boolean }> {
    if (!validDate(fromDate) || !validDate(toDate) || toDate < fromDate) throw new ProjectsError('INVALID', 'Zly zakres dat nieobecnosci.');
    const r = await this.d.store.getResource(resourceId);
    if (!r) throw new ProjectsError('NOT_FOUND', 'Nie znaleziono zasobu.');
    const res = await this.d.store.insertAbsence({ id: this.id(), resourceId, fromDate, toDate });
    if (res.created) await this.audit(actor, 'projects.absence.added', { resource_id: resourceId });
    return { absence: res.value, created: res.created };
  }

  /** Przydzial jest propozycja; potwierdzenie (confirmAssignment) tylko czlowiek. Agent moze proponowac. */
  async proposeAssignment(input: { taskId: string; resourceId: string; loadPerDay: number }, actor: ProjectsActor): Promise<{ assignment: Assignment; created: boolean }> {
    const task = await this.d.store.getWbs(input.taskId);
    if (!task) throw new ProjectsError('NOT_FOUND', 'Nie znaleziono zadania.');
    const res0 = await this.d.store.getResource(input.resourceId);
    if (!res0 || res0.projectId !== task.projectId) throw new ProjectsError('NOT_FOUND', 'Zasob nie nalezy do projektu zadania.');
    await this.mustOpen(task.projectId);
    if (!Number.isInteger(input.loadPerDay) || input.loadPerDay < 1 || input.loadPerDay > 100) throw new ProjectsError('INVALID', 'Obciazenie: 1-100.');
    const res = await this.d.store.insertAssignment({ id: this.id(), projectId: task.projectId, taskId: task.id, resourceId: res0.id, loadPerDay: input.loadPerDay, status: 'proposed', confirmedBy: null, createdAt: this.nowIso() });
    if (res.created) await this.audit(actor, 'projects.assignment.proposed', { assignment_id: res.value.id });
    return { assignment: res.value, created: res.created };
  }

  /** Obciazenie dzien po dniu (przydzialy proponowane i potwierdzone) vs pojemnosc i nieobecnosci. */
  async loadReport(projectId: string, fromDate: string, toDate: string): Promise<LoadDay[]> {
    if (!validDate(fromDate) || !validDate(toDate) || toDate < fromDate) throw new ProjectsError('INVALID', 'Zly zakres dat.');
    if (diffDays(fromDate, toDate) > 730) throw new ProjectsError('INVALID', 'Zakres raportu: do 730 dni.');
    const dates = await this.taskDates(projectId);
    const resources = await this.d.store.listResources(projectId);
    const assignments = await this.d.store.listAssignments(projectId);
    const absences = await this.d.store.listAbsences(projectId);
    const out: LoadDay[] = [];
    for (const r of resources) {
      for (let day = fromDate; day <= toDate; day = addDays(day, 1)) {
        let load = 0;
        for (const a of assignments) {
          const t = dates.get(a.taskId);
          if (a.resourceId === r.id && t && day >= t.start && day < t.end) load += a.loadPerDay;
        }
        const absent = absences.some((x) => x.resourceId === r.id && day >= x.fromDate && day <= x.toDate);
        out.push({ date: day, resourceId: r.id, load, capacity: r.capacityPerDay, absent, overloaded: absent ? load > 0 : load > r.capacityPerDay });
      }
    }
    return out;
  }

  /** Potwierdzenie przydzialu: tylko czlowiek; blokada, gdy powodowalby przeciazenie lub przydzial w czasie nieobecnosci. */
  async confirmAssignment(assignmentId: string, actor: ProjectsActor): Promise<Assignment> {
    this.requireHuman(actor, 'Potwierdzenie przydzialu');
    const a = await this.d.store.getAssignment(assignmentId);
    if (!a) throw new ProjectsError('NOT_FOUND', 'Nie znaleziono przydzialu.');
    if (a.status === 'confirmed') return a;
    const dates = await this.taskDates(a.projectId);
    const t = dates.get(a.taskId);
    if (t) {
      const report = await this.loadReport(a.projectId, t.start, addDays(t.end, -1));
      if (report.some((x) => x.resourceId === a.resourceId && x.overloaded)) throw new ProjectsError('CONFLICT', 'Przydzial powoduje przeciazenie lub koliduje z nieobecnoscia.');
    }
    const next = await this.d.store.confirmAssignment(a.id, actor.id);
    await this.audit(actor, 'projects.assignment.confirmed', { assignment_id: a.id });
    return next ?? a;
  }

  /** RODO: zeruje odnosniki osoby we wszystkich projektach i usuwa jej nieobecnosci oraz przydzialy. */
  async eraseSubject(refId: string, actor: ProjectsActor): Promise<{ resources: number; absences: number; assignments: number; projects: number }> {
    if (!refId) throw new ProjectsError('INVALID', 'Brak osoby.');
    const r = await this.d.store.eraseSubject(refId);
    await this.audit(actor, 'projects.subject.erased', { ...r });
    return r;
  }

  // ---------- T04: budzet i koszty rzeczywiste ----------

  async setBudgetLine(projectId: string, category: BudgetCategory, plannedMinor: number, actor: ProjectsActor): Promise<void> {
    await this.mustOpen(projectId);
    if (!BUDGET_CATEGORIES.includes(category)) throw new ProjectsError('INVALID', 'Nieznana kategoria.');
    if (!Number.isInteger(plannedMinor) || plannedMinor < 0 || plannedMinor > MAX_MINOR) throw new ProjectsError('INVALID', 'Plan: nieujemna liczba calkowita.');
    const b = await this.d.store.insertBudgetIfAbsent({ projectId, status: 'draft', approvedBy: null, approvedAt: null, overrunNotifiedAt: null });
    if (b.status !== 'draft') throw new ProjectsError('CONFLICT', 'Budzet zlozony lub zatwierdzony: zmiana wymaga nowej wersji.');
    await this.d.store.upsertBudgetLine({ projectId, category, plannedMinor });
    await this.audit(actor, 'projects.budget.line', { project_id: projectId, category });
  }

  async submitBudget(projectId: string, actor: ProjectsActor): Promise<{ intentId: string }> {
    await this.mustOpen(projectId);
    const b = await this.d.store.getBudget(projectId);
    if (!b) throw new ProjectsError('CONFLICT', 'Brak budzetu.');
    if (b.status !== 'draft') throw new ProjectsError('CONFLICT', 'Budzet juz zlozony.');
    if ((await this.d.store.listBudgetLines(projectId)).length === 0) throw new ProjectsError('INVALID', 'Pusty budzet.');
    const intentId = await this.enqueue(actor, PROJECT_BUDGET_INTENT, { project_id: projectId });
    await this.d.store.updateBudget(projectId, { status: 'submitted' });
    await this.audit(actor, 'projects.budget.submitted', { project_id: projectId, intent_id: intentId });
    return { intentId };
  }

  async approveBudget(projectId: string, actor: ProjectsActor): Promise<void> {
    this.requireHuman(actor, 'Zatwierdzenie budzetu');
    const b = await this.d.store.getBudget(projectId);
    if (!b || b.status !== 'submitted') throw new ProjectsError('CONFLICT', 'Brak zlozonego budzetu.');
    await this.d.store.updateBudget(projectId, { status: 'approved', approvedBy: actor.id, approvedAt: this.nowIso() });
    await this.audit(actor, 'projects.budget.approved', { project_id: projectId });
  }

  /** Synchronizacja kosztow z ksiegi przez port: idempotentna po entryRef; awaria portu = UNAVAILABLE, bez zmian. */
  async syncActuals(projectId: string, actor: ProjectsActor): Promise<{ added: number; skipped: number }> {
    await this.mustProject(projectId);
    let entries;
    try {
      entries = await this.d.ledger.listProjectCosts(projectId);
    } catch {
      throw new ProjectsError('UNAVAILABLE', 'Ksiega niedostepna.');
    }
    for (const e of entries) {
      if (!e.entryRef || !BUDGET_CATEGORIES.includes(e.category) || !Number.isInteger(e.amountMinor)) throw new ProjectsError('INVALID', 'Wpis ksiegi niepoprawny.');
    }
    let added = 0;
    let skipped = 0;
    const now = this.nowIso();
    for (const e of entries) {
      const r = await this.d.store.insertActual({ projectId, entryRef: e.entryRef, category: e.category, amountMinor: e.amountMinor, syncedAt: now });
      if (r.created) added += 1;
      else skipped += 1;
    }
    if (added > 0) await this.audit(actor, 'projects.costs.synced', { project_id: projectId, added });
    return { added, skipped };
  }

  async budgetReport(projectId: string): Promise<BudgetReport> {
    await this.mustProject(projectId);
    const lines = await this.d.store.listBudgetLines(projectId);
    const actuals = await this.d.store.listActuals(projectId);
    const byCategory = BUDGET_CATEGORIES.map((category) => ({
      category,
      plannedMinor: lines.filter((l) => l.category === category).reduce((s, l) => s + l.plannedMinor, 0),
      actualMinor: actuals.filter((a) => a.category === category).reduce((s, a) => s + a.amountMinor, 0),
    }));
    const plannedMinor = byCategory.reduce((s, c) => s + c.plannedMinor, 0);
    const actualMinor = byCategory.reduce((s, c) => s + c.actualMinor, 0);
    return { plannedMinor, actualMinor, varianceMinor: plannedMinor - actualMinor, byCategory, overrun: lines.length > 0 && actualMinor > plannedMinor };
  }

  /** Przekroczenie zatwierdzonego budzetu: jedno powiadomienie (inbox) na projekt; kolejne wywolania nic nie robia. */
  async checkOverrun(projectId: string, actor: ProjectsActor): Promise<{ notified: boolean }> {
    const b = await this.d.store.getBudget(projectId);
    if (!b || b.status !== 'approved' || b.overrunNotifiedAt !== null) return { notified: false };
    const rep = await this.budgetReport(projectId);
    if (!rep.overrun) return { notified: false };
    const intentId = await this.enqueue(actor, PROJECT_OVERRUN_INTENT, { project_id: projectId });
    await this.d.store.updateBudget(projectId, { overrunNotifiedAt: this.nowIso() });
    await this.audit(actor, 'projects.budget.overrun', { project_id: projectId, intent_id: intentId });
    return { notified: true };
  }

  // ---------- T07: odbior, protokol, fakturowanie z odbioru ----------

  /** Protokol odbioru kamienia milowego: skrot tresci + pozycja w inboxie do podpisu czlowieka. Idempotentne na kamien. */
  async prepareAcceptance(milestoneId: string, protocolText: string, actor: ProjectsActor): Promise<{ acceptance: Acceptance; created: boolean; intentId: string | null }> {
    const m = await this.d.store.getMilestone(milestoneId);
    if (!m) throw new ProjectsError('NOT_FOUND', 'Nie znaleziono kamienia milowego.');
    await this.mustActive(m.projectId);
    if (m.reachedAt !== null) throw new ProjectsError('CONFLICT', 'Kamien milowy juz odebrany.');
    const text = protocolText.trim();
    if (text.length < 1 || text.length > 20000) throw new ProjectsError('INVALID', 'Tresc protokolu: 1-20000 znakow.');
    const res = await this.d.store.insertAcceptance({
      id: this.id(),
      projectId: m.projectId,
      milestoneId: m.id,
      status: 'pending_signature',
      protocolSha256: sha256Hex(text),
      preparedBy: actor.id,
      signedBy: null,
      signedAt: null,
      rejectedBy: null,
      rejectionReason: null,
      createdAt: this.nowIso(),
    });
    if (!res.created) return { acceptance: res.value, created: false, intentId: null };
    const intentId = await this.enqueue(actor, PROJECT_ACCEPTANCE_INTENT, { acceptance_id: res.value.id, milestone_id: m.id, protocol_sha256: res.value.protocolSha256 });
    await this.audit(actor, 'projects.acceptance.prepared', { acceptance_id: res.value.id });
    return { acceptance: res.value, created: true, intentId };
  }

  /** Podpis protokolu: tylko czlowiek, inny niz przygotowujacy, i tylko pod dokladnie ta tresc (skrot). */
  async signAcceptance(acceptanceId: string, protocolSha256: string, actor: ProjectsActor): Promise<Acceptance> {
    this.requireHuman(actor, 'Podpis protokolu odbioru');
    const a = await this.d.store.getAcceptance(acceptanceId);
    if (!a) throw new ProjectsError('NOT_FOUND', 'Nie znaleziono odbioru.');
    if (a.status === 'signed') return a;
    if (a.status !== 'pending_signature') throw new ProjectsError('CONFLICT', 'Odbior nie czeka na podpis.');
    if (a.preparedBy === actor.id) throw new ProjectsError('FORBIDDEN', 'Przygotowujacy nie moze podpisac wlasnego protokolu.');
    if (a.protocolSha256 !== protocolSha256) throw new ProjectsError('CONFLICT', 'Skrot protokolu nie zgadza sie z podpisywana trescia.');
    const now = this.nowIso();
    const next = await this.d.store.updateAcceptance(a.id, { status: 'signed', signedBy: actor.id, signedAt: now });
    await this.d.store.markMilestoneReached(a.milestoneId, actor.id, now);
    await this.audit(actor, 'projects.acceptance.signed', { acceptance_id: a.id, milestone_id: a.milestoneId });
    return next ?? a;
  }

  async rejectAcceptance(acceptanceId: string, reason: RejectionReason, actor: ProjectsActor): Promise<Acceptance> {
    this.requireHuman(actor, 'Odrzucenie odbioru');
    if (!REJECTION_REASONS.includes(reason)) throw new ProjectsError('INVALID', 'Nieznany powod odrzucenia.');
    const a = await this.d.store.getAcceptance(acceptanceId);
    if (!a) throw new ProjectsError('NOT_FOUND', 'Nie znaleziono odbioru.');
    if (a.status !== 'pending_signature') throw new ProjectsError('CONFLICT', 'Odbior nie czeka na podpis.');
    const next = await this.d.store.updateAcceptance(a.id, { status: 'rejected', rejectedBy: actor.id, rejectionReason: reason });
    await this.audit(actor, 'projects.acceptance.rejected', { acceptance_id: a.id, reason_code: reason });
    return next ?? a;
  }

  /** Szkic faktury z podpisanego odbioru (port, tryb draft) + pozycja inboxu do decyzji czlowieka; idempotentny. */
  async draftInvoiceFromAcceptance(acceptanceId: string, actor: ProjectsActor): Promise<{ draft: InvoiceDraft; created: boolean }> {
    const a = await this.d.store.getAcceptance(acceptanceId);
    if (!a) throw new ProjectsError('NOT_FOUND', 'Nie znaleziono odbioru.');
    if (a.status !== 'signed') throw new ProjectsError('CONFLICT', 'Faktura wymaga podpisanego odbioru.');
    const existing = await this.d.store.getInvoiceDraft(a.id);
    if (existing) return { draft: existing, created: false };
    const m = await this.d.store.getMilestone(a.milestoneId);
    if (!m || m.billingMinor === null) throw new ProjectsError('CONFLICT', 'Kamien milowy nie jest fakturowany.');
    let receipt;
    try {
      receipt = await this.d.invoicing.createDraft({ projectRef: a.projectId, acceptanceRef: a.id, amountMinor: m.billingMinor, idempotencyKey: a.id });
    } catch {
      throw new ProjectsError('UNAVAILABLE', 'Fakturowanie niedostepne.');
    }
    const res = await this.d.store.insertInvoiceDraft({ id: this.id(), acceptanceId: a.id, projectId: a.projectId, draftRef: receipt.draftRef, amountMinor: m.billingMinor, createdAt: this.nowIso() });
    if (res.created) {
      const intentId = await this.enqueue(actor, PROJECT_INVOICE_INTENT, { acceptance_id: a.id, draft_ref: receipt.draftRef });
      await this.audit(actor, 'projects.invoice.drafted', { acceptance_id: a.id, intent_id: intentId });
    }
    return { draft: res.value, created: res.created };
  }
}
