import type {
  Absence,
  Acceptance,
  Assignment,
  BudgetLine,
  CostActual,
  Dependency,
  InvoiceDraft,
  Milestone,
  PhaseGate,
  Project,
  ProjectBudget,
  ProjectResource,
  WbsItem,
} from './types.js';

export interface Created<T> {
  value: T;
  created: boolean;
}

export interface ProjectsStore {
  // T01
  /** Idempotentnie po `code`. */
  insertProject(p: Project): Promise<Created<Project>>;
  getProject(id: string): Promise<Project | undefined>;
  /** Katalog projektow, najnowsze pierwsze, z limitem. */
  listProjects(limit: number): Promise<Project[]>;
  updateProject(id: string, patch: Partial<Pick<Project, 'status' | 'currentPhase' | 'approvedBy' | 'approvedAt'>>): Promise<Project | undefined>;
  insertGates(gates: PhaseGate[]): Promise<void>;
  getGate(projectId: string, phase: string): Promise<PhaseGate | undefined>;
  listGates(projectId: string): Promise<PhaseGate[]>;
  updateGate(projectId: string, phase: string, patch: Pick<PhaseGate, 'status' | 'decidedBy' | 'decidedAt'>): Promise<void>;
  /** Idempotentnie po (projectId, parentId, name). */
  insertWbs(i: WbsItem): Promise<Created<WbsItem>>;
  getWbs(id: string): Promise<WbsItem | undefined>;
  listWbs(projectId: string): Promise<WbsItem[]>;
  updateWbsStatus(id: string, status: WbsItem['status']): Promise<WbsItem | undefined>;
  /** Idempotentnie po (projectId, name). */
  insertMilestone(m: Milestone): Promise<Created<Milestone>>;
  getMilestone(id: string): Promise<Milestone | undefined>;
  listMilestones(projectId: string): Promise<Milestone[]>;
  markMilestoneReached(id: string, by: string, atIso: string): Promise<Milestone | undefined>;
  // T02
  insertDependency(d: Dependency): Promise<Created<Dependency>>;
  listDependencies(projectId: string): Promise<Dependency[]>;
  // T03
  insertResource(r: ProjectResource): Promise<Created<ProjectResource>>;
  getResource(id: string): Promise<ProjectResource | undefined>;
  listResources(projectId: string): Promise<ProjectResource[]>;
  insertAbsence(a: Absence): Promise<Created<Absence>>;
  listAbsences(projectId: string): Promise<Absence[]>;
  insertAssignment(a: Assignment): Promise<Created<Assignment>>;
  getAssignment(id: string): Promise<Assignment | undefined>;
  listAssignments(projectId: string): Promise<Assignment[]>;
  confirmAssignment(id: string, by: string): Promise<Assignment | undefined>;
  /** RODO: zeruje odnosnik osoby, usuwa jej nieobecnosci i przydzialy oraz sponsora/kierownika. */
  eraseSubject(refId: string): Promise<{ resources: number; absences: number; assignments: number; projects: number }>;
  // T04
  getBudget(projectId: string): Promise<ProjectBudget | undefined>;
  insertBudgetIfAbsent(b: ProjectBudget): Promise<ProjectBudget>;
  updateBudget(projectId: string, patch: Partial<Pick<ProjectBudget, 'status' | 'approvedBy' | 'approvedAt' | 'overrunNotifiedAt'>>): Promise<ProjectBudget | undefined>;
  upsertBudgetLine(l: BudgetLine): Promise<void>;
  listBudgetLines(projectId: string): Promise<BudgetLine[]>;
  /** Idempotentnie po (projectId, entryRef): zwraca istniejacy wpis zamiast duplikatu. */
  insertActual(a: CostActual): Promise<Created<CostActual>>;
  listActuals(projectId: string): Promise<CostActual[]>;
  // T07
  /** Idempotentnie: jeden aktywny (nieodrzucony) odbior na kamien milowy. */
  insertAcceptance(a: Acceptance): Promise<Created<Acceptance>>;
  getAcceptance(id: string): Promise<Acceptance | undefined>;
  updateAcceptance(id: string, patch: Partial<Pick<Acceptance, 'status' | 'protocolSha256' | 'signedBy' | 'signedAt' | 'rejectedBy' | 'rejectionReason'>>): Promise<Acceptance | undefined>;
  /** Idempotentnie po acceptanceId. */
  insertInvoiceDraft(i: InvoiceDraft): Promise<Created<InvoiceDraft>>;
  getInvoiceDraft(acceptanceId: string): Promise<InvoiceDraft | undefined>;
}

export class InMemoryProjectsStore implements ProjectsStore {
  readonly projects = new Map<string, Project>();
  readonly gates: PhaseGate[] = [];
  readonly wbs = new Map<string, WbsItem>();
  readonly milestones = new Map<string, Milestone>();
  readonly deps: Dependency[] = [];
  readonly resources = new Map<string, ProjectResource>();
  readonly absences = new Map<string, Absence>();
  readonly assignments = new Map<string, Assignment>();
  readonly budgets = new Map<string, ProjectBudget>();
  readonly lines: BudgetLine[] = [];
  readonly actuals: CostActual[] = [];
  readonly acceptances = new Map<string, Acceptance>();
  readonly invoices = new Map<string, InvoiceDraft>();

  async insertProject(p: Project): Promise<Created<Project>> {
    const dup = [...this.projects.values()].find((x) => x.code === p.code);
    if (dup) return { value: dup, created: false };
    this.projects.set(p.id, p);
    return { value: p, created: true };
  }
  async getProject(id: string): Promise<Project | undefined> {
    return this.projects.get(id);
  }
  async listProjects(limit: number): Promise<Project[]> {
    return [...this.projects.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.code.localeCompare(b.code)).slice(0, limit);
  }
  async updateProject(id: string, patch: Partial<Pick<Project, 'status' | 'currentPhase' | 'approvedBy' | 'approvedAt'>>): Promise<Project | undefined> {
    const cur = this.projects.get(id);
    if (!cur) return undefined;
    const next = { ...cur, ...patch };
    this.projects.set(id, next);
    return next;
  }
  async insertGates(gates: PhaseGate[]): Promise<void> {
    for (const g of gates) if (!this.gates.some((x) => x.projectId === g.projectId && x.phase === g.phase)) this.gates.push(g);
  }
  async getGate(projectId: string, phase: string): Promise<PhaseGate | undefined> {
    return this.gates.find((g) => g.projectId === projectId && g.phase === phase);
  }
  async listGates(projectId: string): Promise<PhaseGate[]> {
    return this.gates.filter((g) => g.projectId === projectId);
  }
  async updateGate(projectId: string, phase: string, patch: Pick<PhaseGate, 'status' | 'decidedBy' | 'decidedAt'>): Promise<void> {
    const i = this.gates.findIndex((g) => g.projectId === projectId && g.phase === phase);
    const cur = this.gates[i];
    if (cur) this.gates[i] = { ...cur, ...patch };
  }
  async insertWbs(i: WbsItem): Promise<Created<WbsItem>> {
    const dup = [...this.wbs.values()].find((x) => x.projectId === i.projectId && x.parentId === i.parentId && x.name === i.name);
    if (dup) return { value: dup, created: false };
    this.wbs.set(i.id, i);
    return { value: i, created: true };
  }
  async getWbs(id: string): Promise<WbsItem | undefined> {
    return this.wbs.get(id);
  }
  async listWbs(projectId: string): Promise<WbsItem[]> {
    return [...this.wbs.values()].filter((x) => x.projectId === projectId);
  }
  async updateWbsStatus(id: string, status: WbsItem['status']): Promise<WbsItem | undefined> {
    const cur = this.wbs.get(id);
    if (!cur) return undefined;
    const next = { ...cur, status };
    this.wbs.set(id, next);
    return next;
  }
  async insertMilestone(m: Milestone): Promise<Created<Milestone>> {
    const dup = [...this.milestones.values()].find((x) => x.projectId === m.projectId && x.name === m.name);
    if (dup) return { value: dup, created: false };
    this.milestones.set(m.id, m);
    return { value: m, created: true };
  }
  async getMilestone(id: string): Promise<Milestone | undefined> {
    return this.milestones.get(id);
  }
  async listMilestones(projectId: string): Promise<Milestone[]> {
    return [...this.milestones.values()].filter((x) => x.projectId === projectId);
  }
  async markMilestoneReached(id: string, by: string, atIso: string): Promise<Milestone | undefined> {
    const cur = this.milestones.get(id);
    if (!cur) return undefined;
    const next = { ...cur, reachedAt: cur.reachedAt ?? atIso, reachedBy: cur.reachedBy ?? by };
    this.milestones.set(id, next);
    return next;
  }
  async insertDependency(d: Dependency): Promise<Created<Dependency>> {
    const dup = this.deps.find((x) => x.predecessorId === d.predecessorId && x.successorId === d.successorId);
    if (dup) return { value: dup, created: false };
    this.deps.push(d);
    return { value: d, created: true };
  }
  async listDependencies(projectId: string): Promise<Dependency[]> {
    return this.deps.filter((d) => d.projectId === projectId);
  }
  async insertResource(r: ProjectResource): Promise<Created<ProjectResource>> {
    if (r.refId !== null) {
      const dup = [...this.resources.values()].find((x) => x.projectId === r.projectId && x.kind === r.kind && x.refId === r.refId);
      if (dup) return { value: dup, created: false };
    }
    this.resources.set(r.id, r);
    return { value: r, created: true };
  }
  async getResource(id: string): Promise<ProjectResource | undefined> {
    return this.resources.get(id);
  }
  async listResources(projectId: string): Promise<ProjectResource[]> {
    return [...this.resources.values()].filter((x) => x.projectId === projectId);
  }
  async insertAbsence(a: Absence): Promise<Created<Absence>> {
    const dup = [...this.absences.values()].find((x) => x.resourceId === a.resourceId && x.fromDate === a.fromDate && x.toDate === a.toDate);
    if (dup) return { value: dup, created: false };
    this.absences.set(a.id, a);
    return { value: a, created: true };
  }
  async listAbsences(projectId: string): Promise<Absence[]> {
    const ids = new Set([...this.resources.values()].filter((r) => r.projectId === projectId).map((r) => r.id));
    return [...this.absences.values()].filter((a) => ids.has(a.resourceId));
  }
  async insertAssignment(a: Assignment): Promise<Created<Assignment>> {
    const dup = [...this.assignments.values()].find((x) => x.taskId === a.taskId && x.resourceId === a.resourceId);
    if (dup) return { value: dup, created: false };
    this.assignments.set(a.id, a);
    return { value: a, created: true };
  }
  async getAssignment(id: string): Promise<Assignment | undefined> {
    return this.assignments.get(id);
  }
  async listAssignments(projectId: string): Promise<Assignment[]> {
    return [...this.assignments.values()].filter((x) => x.projectId === projectId);
  }
  async confirmAssignment(id: string, by: string): Promise<Assignment | undefined> {
    const cur = this.assignments.get(id);
    if (!cur) return undefined;
    const next: Assignment = { ...cur, status: 'confirmed', confirmedBy: cur.confirmedBy ?? by };
    this.assignments.set(id, next);
    return next;
  }
  async eraseSubject(refId: string): Promise<{ resources: number; absences: number; assignments: number; projects: number }> {
    const mine = [...this.resources.values()].filter((r) => r.refId === refId);
    const ids = new Set(mine.map((r) => r.id));
    let absences = 0;
    let assignments = 0;
    for (const [k, a] of [...this.absences]) if (ids.has(a.resourceId)) {
      this.absences.delete(k);
      absences += 1;
    }
    for (const [k, a] of [...this.assignments]) if (ids.has(a.resourceId)) {
      this.assignments.delete(k);
      assignments += 1;
    }
    for (const r of mine) this.resources.set(r.id, { ...r, refId: null });
    let projects = 0;
    for (const p of [...this.projects.values()]) {
      if (p.sponsorId === refId || p.managerId === refId) {
        this.projects.set(p.id, { ...p, sponsorId: p.sponsorId === refId ? null : p.sponsorId, managerId: p.managerId === refId ? null : p.managerId });
        projects += 1;
      }
    }
    return { resources: mine.length, absences, assignments, projects };
  }
  async getBudget(projectId: string): Promise<ProjectBudget | undefined> {
    return this.budgets.get(projectId);
  }
  async insertBudgetIfAbsent(b: ProjectBudget): Promise<ProjectBudget> {
    const cur = this.budgets.get(b.projectId);
    if (cur) return cur;
    this.budgets.set(b.projectId, b);
    return b;
  }
  async updateBudget(projectId: string, patch: Partial<Pick<ProjectBudget, 'status' | 'approvedBy' | 'approvedAt' | 'overrunNotifiedAt'>>): Promise<ProjectBudget | undefined> {
    const cur = this.budgets.get(projectId);
    if (!cur) return undefined;
    const next = { ...cur, ...patch };
    this.budgets.set(projectId, next);
    return next;
  }
  async upsertBudgetLine(l: BudgetLine): Promise<void> {
    const i = this.lines.findIndex((x) => x.projectId === l.projectId && x.category === l.category);
    if (i >= 0) this.lines[i] = l;
    else this.lines.push(l);
  }
  async listBudgetLines(projectId: string): Promise<BudgetLine[]> {
    return this.lines.filter((l) => l.projectId === projectId);
  }
  async insertActual(a: CostActual): Promise<Created<CostActual>> {
    const dup = this.actuals.find((x) => x.projectId === a.projectId && x.entryRef === a.entryRef);
    if (dup) return { value: dup, created: false };
    this.actuals.push(a);
    return { value: a, created: true };
  }
  async listActuals(projectId: string): Promise<CostActual[]> {
    return this.actuals.filter((x) => x.projectId === projectId);
  }
  async insertAcceptance(a: Acceptance): Promise<Created<Acceptance>> {
    const dup = [...this.acceptances.values()].find((x) => x.milestoneId === a.milestoneId && x.status !== 'rejected');
    if (dup) return { value: dup, created: false };
    this.acceptances.set(a.id, a);
    return { value: a, created: true };
  }
  async getAcceptance(id: string): Promise<Acceptance | undefined> {
    return this.acceptances.get(id);
  }
  async updateAcceptance(id: string, patch: Partial<Pick<Acceptance, 'status' | 'protocolSha256' | 'signedBy' | 'signedAt' | 'rejectedBy' | 'rejectionReason'>>): Promise<Acceptance | undefined> {
    const cur = this.acceptances.get(id);
    if (!cur) return undefined;
    const next = { ...cur, ...patch };
    this.acceptances.set(id, next);
    return next;
  }
  async insertInvoiceDraft(i: InvoiceDraft): Promise<Created<InvoiceDraft>> {
    const dup = this.invoices.get(i.acceptanceId);
    if (dup) return { value: dup, created: false };
    this.invoices.set(i.acceptanceId, i);
    return { value: i, created: true };
  }
  async getInvoiceDraft(acceptanceId: string): Promise<InvoiceDraft | undefined> {
    return this.invoices.get(acceptanceId);
  }
}
