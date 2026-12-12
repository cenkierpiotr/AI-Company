import type { Queryable } from '../safety/counter-store.js';
import type { Created, ProjectsStore } from './store.js';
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

type Row = Record<string, unknown>;
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));
const dateOnly = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const sOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const nOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

const toProject = (r: Row): Project => ({
  id: String(r['id']),
  code: String(r['code']),
  name: String(r['name']),
  methodology: String(r['methodology']) as Project['methodology'],
  status: String(r['status']) as Project['status'],
  currentPhase: sOrNull(r['current_phase']),
  sponsorId: sOrNull(r['sponsor_id']),
  managerId: sOrNull(r['manager_id']),
  startDate: dateOnly(r['start_date']),
  createdAt: iso(r['created_at']),
  approvedBy: sOrNull(r['approved_by']),
  approvedAt: isoOrNull(r['approved_at']),
});
const toGate = (r: Row): PhaseGate => ({ projectId: String(r['project_id']), phase: String(r['phase']), status: String(r['status']) as PhaseGate['status'], decidedBy: sOrNull(r['decided_by']), decidedAt: isoOrNull(r['decided_at']) });
const toWbs = (r: Row): WbsItem => ({
  id: String(r['id']),
  projectId: String(r['project_id']),
  parentId: sOrNull(r['parent_id']),
  code: String(r['code']),
  name: String(r['name']),
  phase: String(r['phase']),
  durationDays: Number(r['duration_days']),
  status: String(r['status']) as WbsItem['status'],
  createdAt: iso(r['created_at']),
});
const toMilestone = (r: Row): Milestone => ({
  id: String(r['id']),
  projectId: String(r['project_id']),
  name: String(r['name']),
  phase: String(r['phase']),
  dueDate: dateOnly(r['due_date']),
  billingMinor: nOrNull(r['billing_minor']),
  reachedAt: isoOrNull(r['reached_at']),
  reachedBy: sOrNull(r['reached_by']),
});
const toDep = (r: Row): Dependency => ({ projectId: String(r['project_id']), predecessorId: String(r['predecessor_id']), successorId: String(r['successor_id']), lagDays: Number(r['lag_days']) });
const toResource = (r: Row): ProjectResource => ({
  id: String(r['id']),
  projectId: String(r['project_id']),
  kind: String(r['kind']) as ProjectResource['kind'],
  refId: sOrNull(r['ref_id']),
  role: String(r['role']) as ProjectResource['role'],
  capacityPerDay: Number(r['capacity_per_day']),
});
const toAbsence = (r: Row): Absence => ({ id: String(r['id']), resourceId: String(r['resource_id']), fromDate: dateOnly(r['from_date']), toDate: dateOnly(r['to_date']) });
const toAssignment = (r: Row): Assignment => ({
  id: String(r['id']),
  projectId: String(r['project_id']),
  taskId: String(r['task_id']),
  resourceId: String(r['resource_id']),
  loadPerDay: Number(r['load_per_day']),
  status: String(r['status']) as Assignment['status'],
  confirmedBy: sOrNull(r['confirmed_by']),
  createdAt: iso(r['created_at']),
});
const toBudget = (r: Row): ProjectBudget => ({
  projectId: String(r['project_id']),
  status: String(r['status']) as ProjectBudget['status'],
  approvedBy: sOrNull(r['approved_by']),
  approvedAt: isoOrNull(r['approved_at']),
  overrunNotifiedAt: isoOrNull(r['overrun_notified_at']),
});
const toLine = (r: Row): BudgetLine => ({ projectId: String(r['project_id']), category: String(r['category']) as BudgetLine['category'], plannedMinor: Number(r['planned_minor']) });
const toActual = (r: Row): CostActual => ({
  projectId: String(r['project_id']),
  entryRef: String(r['entry_ref']),
  category: String(r['category']) as CostActual['category'],
  amountMinor: Number(r['amount_minor']),
  syncedAt: iso(r['synced_at']),
});
const toAcceptance = (r: Row): Acceptance => ({
  id: String(r['id']),
  projectId: String(r['project_id']),
  milestoneId: String(r['milestone_id']),
  status: String(r['status']) as Acceptance['status'],
  protocolSha256: String(r['protocol_sha256']),
  preparedBy: String(r['prepared_by']),
  signedBy: sOrNull(r['signed_by']),
  signedAt: isoOrNull(r['signed_at']),
  rejectedBy: sOrNull(r['rejected_by']),
  rejectionReason: sOrNull(r['rejection_reason']) as Acceptance['rejectionReason'],
  createdAt: iso(r['created_at']),
});
const toInvoice = (r: Row): InvoiceDraft => ({
  id: String(r['id']),
  acceptanceId: String(r['acceptance_id']),
  projectId: String(r['project_id']),
  draftRef: String(r['draft_ref']),
  amountMinor: Number(r['amount_minor']),
  createdAt: iso(r['created_at']),
});

/** Dynamiczny UPDATE ograniczony do bialej listy kolumn (nazwy kolumn nigdy z wejscia uzytkownika). */
async function patchRow(db: Queryable, table: string, keyCol: string, key: string, cols: Record<string, string>, patch: Record<string, unknown>): Promise<Row | undefined> {
  const sets: string[] = [];
  const vals: unknown[] = [key];
  for (const [field, col] of Object.entries(cols)) {
    if (field in patch) {
      vals.push(patch[field]);
      sets.push(`${col} = $${vals.length}`);
    }
  }
  if (sets.length === 0) return (await db.query(`SELECT * FROM ${table} WHERE ${keyCol} = $1`, [key])).rows[0];
  return (await db.query(`UPDATE ${table} SET ${sets.join(', ')} WHERE ${keyCol} = $1 RETURNING *`, vals)).rows[0];
}

export class PgProjectsStore implements ProjectsStore {
  constructor(private readonly db: Queryable) {}

  private async one(sql: string, params: unknown[]): Promise<Row | undefined> {
    return (await this.db.query(sql, params)).rows[0];
  }
  private async many(sql: string, params: unknown[]): Promise<Row[]> {
    return (await this.db.query(sql, params)).rows;
  }

  async insertProject(p: Project): Promise<Created<Project>> {
    const ins = await this.one(
      `INSERT INTO projects (id, code, name, methodology, status, current_phase, sponsor_id, manager_id, start_date, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (code) DO NOTHING RETURNING *`,
      [p.id, p.code, p.name, p.methodology, p.status, p.currentPhase, p.sponsorId, p.managerId, p.startDate, p.createdAt],
    );
    if (ins) return { value: toProject(ins), created: true };
    const ex = await this.one('SELECT * FROM projects WHERE code = $1', [p.code]);
    return { value: toProject(ex as Row), created: false };
  }
  async getProject(id: string): Promise<Project | undefined> {
    const r = await this.one('SELECT * FROM projects WHERE id = $1', [id]);
    return r ? toProject(r) : undefined;
  }
  async listProjects(limit: number): Promise<Project[]> {
    return (await this.many('SELECT * FROM projects ORDER BY created_at DESC, code ASC LIMIT $1', [limit])).map(toProject);
  }
  async updateProject(id: string, patch: Partial<Pick<Project, 'status' | 'currentPhase' | 'approvedBy' | 'approvedAt'>>): Promise<Project | undefined> {
    const r = await patchRow(this.db, 'projects', 'id', id, { status: 'status', currentPhase: 'current_phase', approvedBy: 'approved_by', approvedAt: 'approved_at' }, patch);
    return r ? toProject(r) : undefined;
  }
  async insertGates(gates: PhaseGate[]): Promise<void> {
    for (const g of gates) await this.db.query('INSERT INTO project_gates (project_id, phase, status) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [g.projectId, g.phase, g.status]);
  }
  async getGate(projectId: string, phase: string): Promise<PhaseGate | undefined> {
    const r = await this.one('SELECT * FROM project_gates WHERE project_id = $1 AND phase = $2', [projectId, phase]);
    return r ? toGate(r) : undefined;
  }
  async listGates(projectId: string): Promise<PhaseGate[]> {
    return (await this.many('SELECT * FROM project_gates WHERE project_id = $1', [projectId])).map(toGate);
  }
  async updateGate(projectId: string, phase: string, patch: Pick<PhaseGate, 'status' | 'decidedBy' | 'decidedAt'>): Promise<void> {
    await this.db.query('UPDATE project_gates SET status = $3, decided_by = $4, decided_at = $5 WHERE project_id = $1 AND phase = $2', [projectId, phase, patch.status, patch.decidedBy, patch.decidedAt]);
  }
  async insertWbs(i: WbsItem): Promise<Created<WbsItem>> {
    const ins = await this.one(
      `INSERT INTO project_wbs (id, project_id, parent_id, code, name, phase, duration_days, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT DO NOTHING RETURNING *`,
      [i.id, i.projectId, i.parentId, i.code, i.name, i.phase, i.durationDays, i.status, i.createdAt],
    );
    if (ins) return { value: toWbs(ins), created: true };
    const ex = await this.one('SELECT * FROM project_wbs WHERE project_id = $1 AND parent_id IS NOT DISTINCT FROM $2 AND name = $3', [i.projectId, i.parentId, i.name]);
    if (!ex) throw new Error('kolizja kodu WBS (rownolegle dodanie)');
    return { value: toWbs(ex), created: false };
  }
  async getWbs(id: string): Promise<WbsItem | undefined> {
    const r = await this.one('SELECT * FROM project_wbs WHERE id = $1', [id]);
    return r ? toWbs(r) : undefined;
  }
  async listWbs(projectId: string): Promise<WbsItem[]> {
    return (await this.many('SELECT * FROM project_wbs WHERE project_id = $1 ORDER BY created_at, id', [projectId])).map(toWbs);
  }
  async updateWbsStatus(id: string, status: WbsItem['status']): Promise<WbsItem | undefined> {
    const r = await this.one('UPDATE project_wbs SET status = $2 WHERE id = $1 RETURNING *', [id, status]);
    return r ? toWbs(r) : undefined;
  }
  async insertMilestone(m: Milestone): Promise<Created<Milestone>> {
    const ins = await this.one(
      `INSERT INTO project_milestones (id, project_id, name, phase, due_date, billing_minor)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (project_id, name) DO NOTHING RETURNING *`,
      [m.id, m.projectId, m.name, m.phase, m.dueDate, m.billingMinor],
    );
    if (ins) return { value: toMilestone(ins), created: true };
    const ex = await this.one('SELECT * FROM project_milestones WHERE project_id = $1 AND name = $2', [m.projectId, m.name]);
    return { value: toMilestone(ex as Row), created: false };
  }
  async getMilestone(id: string): Promise<Milestone | undefined> {
    const r = await this.one('SELECT * FROM project_milestones WHERE id = $1', [id]);
    return r ? toMilestone(r) : undefined;
  }
  async listMilestones(projectId: string): Promise<Milestone[]> {
    return (await this.many('SELECT * FROM project_milestones WHERE project_id = $1 ORDER BY due_date, id', [projectId])).map(toMilestone);
  }
  async markMilestoneReached(id: string, by: string, atIso: string): Promise<Milestone | undefined> {
    const r = await this.one('UPDATE project_milestones SET reached_at = COALESCE(reached_at, $3), reached_by = COALESCE(reached_by, $2) WHERE id = $1 RETURNING *', [id, by, atIso]);
    return r ? toMilestone(r) : undefined;
  }
  async insertDependency(d: Dependency): Promise<Created<Dependency>> {
    const ins = await this.one('INSERT INTO project_dependencies (project_id, predecessor_id, successor_id, lag_days) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING *', [d.projectId, d.predecessorId, d.successorId, d.lagDays]);
    if (ins) return { value: toDep(ins), created: true };
    const ex = await this.one('SELECT * FROM project_dependencies WHERE predecessor_id = $1 AND successor_id = $2', [d.predecessorId, d.successorId]);
    return { value: toDep(ex as Row), created: false };
  }
  async listDependencies(projectId: string): Promise<Dependency[]> {
    return (await this.many('SELECT * FROM project_dependencies WHERE project_id = $1', [projectId])).map(toDep);
  }
  async insertResource(r: ProjectResource): Promise<Created<ProjectResource>> {
    const ins = await this.one(
      'INSERT INTO project_resources (id, project_id, kind, ref_id, role, capacity_per_day) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING *',
      [r.id, r.projectId, r.kind, r.refId, r.role, r.capacityPerDay],
    );
    if (ins) return { value: toResource(ins), created: true };
    const ex = await this.one('SELECT * FROM project_resources WHERE project_id = $1 AND kind = $2 AND ref_id = $3', [r.projectId, r.kind, r.refId]);
    return { value: toResource(ex as Row), created: false };
  }
  async getResource(id: string): Promise<ProjectResource | undefined> {
    const r = await this.one('SELECT * FROM project_resources WHERE id = $1', [id]);
    return r ? toResource(r) : undefined;
  }
  async listResources(projectId: string): Promise<ProjectResource[]> {
    return (await this.many('SELECT * FROM project_resources WHERE project_id = $1 ORDER BY id', [projectId])).map(toResource);
  }
  async insertAbsence(a: Absence): Promise<Created<Absence>> {
    const ins = await this.one('INSERT INTO project_absences (id, resource_id, from_date, to_date) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING *', [a.id, a.resourceId, a.fromDate, a.toDate]);
    if (ins) return { value: toAbsence(ins), created: true };
    const ex = await this.one('SELECT * FROM project_absences WHERE resource_id = $1 AND from_date = $2 AND to_date = $3', [a.resourceId, a.fromDate, a.toDate]);
    return { value: toAbsence(ex as Row), created: false };
  }
  async listAbsences(projectId: string): Promise<Absence[]> {
    return (await this.many('SELECT a.* FROM project_absences a JOIN project_resources r ON r.id = a.resource_id WHERE r.project_id = $1', [projectId])).map(toAbsence);
  }
  async insertAssignment(a: Assignment): Promise<Created<Assignment>> {
    const ins = await this.one(
      `INSERT INTO project_assignments (id, project_id, task_id, resource_id, load_per_day, status, confirmed_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (task_id, resource_id) DO NOTHING RETURNING *`,
      [a.id, a.projectId, a.taskId, a.resourceId, a.loadPerDay, a.status, a.confirmedBy, a.createdAt],
    );
    if (ins) return { value: toAssignment(ins), created: true };
    const ex = await this.one('SELECT * FROM project_assignments WHERE task_id = $1 AND resource_id = $2', [a.taskId, a.resourceId]);
    return { value: toAssignment(ex as Row), created: false };
  }
  async getAssignment(id: string): Promise<Assignment | undefined> {
    const r = await this.one('SELECT * FROM project_assignments WHERE id = $1', [id]);
    return r ? toAssignment(r) : undefined;
  }
  async listAssignments(projectId: string): Promise<Assignment[]> {
    return (await this.many('SELECT * FROM project_assignments WHERE project_id = $1 ORDER BY created_at, id', [projectId])).map(toAssignment);
  }
  async confirmAssignment(id: string, by: string): Promise<Assignment | undefined> {
    const r = await this.one("UPDATE project_assignments SET status = 'confirmed', confirmed_by = COALESCE(confirmed_by, $2) WHERE id = $1 RETURNING *", [id, by]);
    return r ? toAssignment(r) : undefined;
  }
  async eraseSubject(refId: string): Promise<{ resources: number; absences: number; assignments: number; projects: number }> {
    const ids = (await this.many('SELECT id FROM project_resources WHERE ref_id = $1', [refId])).map((r) => String(r['id']));
    let absences = 0;
    let assignments = 0;
    if (ids.length > 0) {
      absences = (await this.db.query('DELETE FROM project_absences WHERE resource_id = ANY($1::uuid[]) RETURNING id', [ids])).rows.length;
      assignments = (await this.db.query('DELETE FROM project_assignments WHERE resource_id = ANY($1::uuid[]) RETURNING id', [ids])).rows.length;
      await this.db.query('UPDATE project_resources SET ref_id = NULL WHERE ref_id = $1', [refId]);
    }
    const projects = (await this.db.query('UPDATE projects SET sponsor_id = CASE WHEN sponsor_id = $1 THEN NULL ELSE sponsor_id END, manager_id = CASE WHEN manager_id = $1 THEN NULL ELSE manager_id END WHERE sponsor_id = $1 OR manager_id = $1 RETURNING id', [refId])).rows.length;
    return { resources: ids.length, absences, assignments, projects };
  }
  async getBudget(projectId: string): Promise<ProjectBudget | undefined> {
    const r = await this.one('SELECT * FROM project_budgets WHERE project_id = $1', [projectId]);
    return r ? toBudget(r) : undefined;
  }
  async insertBudgetIfAbsent(b: ProjectBudget): Promise<ProjectBudget> {
    await this.db.query("INSERT INTO project_budgets (project_id, status) VALUES ($1, 'draft') ON CONFLICT DO NOTHING", [b.projectId]);
    return toBudget((await this.one('SELECT * FROM project_budgets WHERE project_id = $1', [b.projectId])) as Row);
  }
  async updateBudget(projectId: string, patch: Partial<Pick<ProjectBudget, 'status' | 'approvedBy' | 'approvedAt' | 'overrunNotifiedAt'>>): Promise<ProjectBudget | undefined> {
    const r = await patchRow(this.db, 'project_budgets', 'project_id', projectId, { status: 'status', approvedBy: 'approved_by', approvedAt: 'approved_at', overrunNotifiedAt: 'overrun_notified_at' }, patch);
    return r ? toBudget(r) : undefined;
  }
  async upsertBudgetLine(l: BudgetLine): Promise<void> {
    await this.db.query('INSERT INTO project_budget_lines (project_id, category, planned_minor) VALUES ($1, $2, $3) ON CONFLICT (project_id, category) DO UPDATE SET planned_minor = EXCLUDED.planned_minor', [l.projectId, l.category, l.plannedMinor]);
  }
  async listBudgetLines(projectId: string): Promise<BudgetLine[]> {
    return (await this.many('SELECT * FROM project_budget_lines WHERE project_id = $1', [projectId])).map(toLine);
  }
  async insertActual(a: CostActual): Promise<Created<CostActual>> {
    const ins = await this.one(
      'INSERT INTO project_cost_actuals (project_id, entry_ref, category, amount_minor, synced_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING *',
      [a.projectId, a.entryRef, a.category, a.amountMinor, a.syncedAt],
    );
    if (ins) return { value: toActual(ins), created: true };
    const ex = await this.one('SELECT * FROM project_cost_actuals WHERE project_id = $1 AND entry_ref = $2', [a.projectId, a.entryRef]);
    return { value: toActual(ex as Row), created: false };
  }
  async listActuals(projectId: string): Promise<CostActual[]> {
    return (await this.many('SELECT * FROM project_cost_actuals WHERE project_id = $1 ORDER BY entry_ref', [projectId])).map(toActual);
  }
  async insertAcceptance(a: Acceptance): Promise<Created<Acceptance>> {
    const ins = await this.one(
      `INSERT INTO project_acceptances (id, project_id, milestone_id, status, protocol_sha256, prepared_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING *`,
      [a.id, a.projectId, a.milestoneId, a.status, a.protocolSha256, a.preparedBy, a.createdAt],
    );
    if (ins) return { value: toAcceptance(ins), created: true };
    const ex = await this.one("SELECT * FROM project_acceptances WHERE milestone_id = $1 AND status <> 'rejected'", [a.milestoneId]);
    return { value: toAcceptance(ex as Row), created: false };
  }
  async getAcceptance(id: string): Promise<Acceptance | undefined> {
    const r = await this.one('SELECT * FROM project_acceptances WHERE id = $1', [id]);
    return r ? toAcceptance(r) : undefined;
  }
  async updateAcceptance(id: string, patch: Partial<Pick<Acceptance, 'status' | 'protocolSha256' | 'signedBy' | 'signedAt' | 'rejectedBy' | 'rejectionReason'>>): Promise<Acceptance | undefined> {
    const r = await patchRow(
      this.db,
      'project_acceptances',
      'id',
      id,
      { status: 'status', protocolSha256: 'protocol_sha256', signedBy: 'signed_by', signedAt: 'signed_at', rejectedBy: 'rejected_by', rejectionReason: 'rejection_reason' },
      patch,
    );
    return r ? toAcceptance(r) : undefined;
  }
  async insertInvoiceDraft(i: InvoiceDraft): Promise<Created<InvoiceDraft>> {
    const ins = await this.one(
      'INSERT INTO project_invoice_drafts (id, acceptance_id, project_id, draft_ref, amount_minor, created_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (acceptance_id) DO NOTHING RETURNING *',
      [i.id, i.acceptanceId, i.projectId, i.draftRef, i.amountMinor, i.createdAt],
    );
    if (ins) return { value: toInvoice(ins), created: true };
    const ex = await this.one('SELECT * FROM project_invoice_drafts WHERE acceptance_id = $1', [i.acceptanceId]);
    return { value: toInvoice(ex as Row), created: false };
  }
  async getInvoiceDraft(acceptanceId: string): Promise<InvoiceDraft | undefined> {
    const r = await this.one('SELECT * FROM project_invoice_drafts WHERE acceptance_id = $1', [acceptanceId]);
    return r ? toInvoice(r) : undefined;
  }
}
