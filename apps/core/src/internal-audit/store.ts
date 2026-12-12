import type { Queryable } from '../safety/counter-store.js';
import type { AuditReport, Finding, IaAudit, RemediationAction } from './types.js';

export interface InternalAuditStore {
  /** Idempotentnie po (tytul bez wielkosci liter, data). */
  insertAudit(a: IaAudit): Promise<{ audit: IaAudit; created: boolean }>;
  getAudit(id: string): Promise<IaAudit | undefined>;
  updateAudit(id: string, patch: Partial<Pick<IaAudit, 'status' | 'updatedAt'>>): Promise<IaAudit | undefined>;
  listAudits(): Promise<IaAudit[]>;
  /** Idempotentnie po (audyt, tytul bez wielkosci liter). */
  insertFinding(f: Finding): Promise<{ finding: Finding; created: boolean }>;
  getFinding(id: string): Promise<Finding | undefined>;
  updateFinding(id: string, patch: Partial<Pick<Finding, 'status' | 'closedBy' | 'updatedAt'>>): Promise<Finding | undefined>;
  listFindings(auditId: string): Promise<Finding[]>;
  /** Idempotentnie po (ustalenie, opis bez wielkosci liter). */
  insertAction(a: RemediationAction): Promise<{ action: RemediationAction; created: boolean }>;
  getAction(id: string): Promise<RemediationAction | undefined>;
  updateAction(id: string, patch: Partial<Pick<RemediationAction, 'status' | 'updatedAt'>>): Promise<RemediationAction | undefined>;
  listActions(findingId: string): Promise<RemediationAction[]>;
  listAllActions(): Promise<RemediationAction[]>;
  getReport(auditId: string): Promise<AuditReport | undefined>;
  /** Jeden raport na audyt: drugi insert zwraca istniejacy. */
  insertReport(r: AuditReport): Promise<{ report: AuditReport; created: boolean }>;
  updateReport(auditId: string, patch: Partial<Pick<AuditReport, 'body' | 'status' | 'finalBy' | 'updatedAt'>>): Promise<AuditReport | undefined>;
}

const norm = (s: string): string => s.trim().toLowerCase();

export class InMemoryInternalAuditStore implements InternalAuditStore {
  readonly audits = new Map<string, IaAudit>();
  readonly findings = new Map<string, Finding>();
  readonly actions = new Map<string, RemediationAction>();
  readonly reports = new Map<string, AuditReport>();

  async insertAudit(a: IaAudit): Promise<{ audit: IaAudit; created: boolean }> {
    const dup = [...this.audits.values()].find((x) => norm(x.title) === norm(a.title) && x.plannedFor === a.plannedFor);
    if (dup) return { audit: dup, created: false };
    this.audits.set(a.id, a);
    return { audit: a, created: true };
  }
  async getAudit(id: string): Promise<IaAudit | undefined> {
    return this.audits.get(id);
  }
  async updateAudit(id: string, patch: Partial<Pick<IaAudit, 'status' | 'updatedAt'>>): Promise<IaAudit | undefined> {
    const cur = this.audits.get(id);
    if (!cur) return undefined;
    const next = { ...cur, ...patch };
    this.audits.set(id, next);
    return next;
  }
  async listAudits(): Promise<IaAudit[]> {
    return [...this.audits.values()].sort((a, b) => (a.plannedFor < b.plannedFor ? -1 : a.plannedFor > b.plannedFor ? 1 : 0));
  }
  async insertFinding(f: Finding): Promise<{ finding: Finding; created: boolean }> {
    const dup = [...this.findings.values()].find((x) => x.auditId === f.auditId && norm(x.title) === norm(f.title));
    if (dup) return { finding: dup, created: false };
    this.findings.set(f.id, f);
    return { finding: f, created: true };
  }
  async getFinding(id: string): Promise<Finding | undefined> {
    return this.findings.get(id);
  }
  async updateFinding(id: string, patch: Partial<Pick<Finding, 'status' | 'closedBy' | 'updatedAt'>>): Promise<Finding | undefined> {
    const cur = this.findings.get(id);
    if (!cur) return undefined;
    const next = { ...cur, ...patch };
    this.findings.set(id, next);
    return next;
  }
  async listFindings(auditId: string): Promise<Finding[]> {
    return [...this.findings.values()].filter((f) => f.auditId === auditId);
  }
  async insertAction(a: RemediationAction): Promise<{ action: RemediationAction; created: boolean }> {
    const dup = [...this.actions.values()].find((x) => x.findingId === a.findingId && norm(x.description) === norm(a.description));
    if (dup) return { action: dup, created: false };
    this.actions.set(a.id, a);
    return { action: a, created: true };
  }
  async getAction(id: string): Promise<RemediationAction | undefined> {
    return this.actions.get(id);
  }
  async updateAction(id: string, patch: Partial<Pick<RemediationAction, 'status' | 'updatedAt'>>): Promise<RemediationAction | undefined> {
    const cur = this.actions.get(id);
    if (!cur) return undefined;
    const next = { ...cur, ...patch };
    this.actions.set(id, next);
    return next;
  }
  async listActions(findingId: string): Promise<RemediationAction[]> {
    return [...this.actions.values()].filter((a) => a.findingId === findingId);
  }
  async listAllActions(): Promise<RemediationAction[]> {
    return [...this.actions.values()];
  }
  async getReport(auditId: string): Promise<AuditReport | undefined> {
    return this.reports.get(auditId);
  }
  async insertReport(r: AuditReport): Promise<{ report: AuditReport; created: boolean }> {
    const dup = this.reports.get(r.auditId);
    if (dup) return { report: dup, created: false };
    this.reports.set(r.auditId, r);
    return { report: r, created: true };
  }
  async updateReport(auditId: string, patch: Partial<Pick<AuditReport, 'body' | 'status' | 'finalBy' | 'updatedAt'>>): Promise<AuditReport | undefined> {
    const cur = this.reports.get(auditId);
    if (!cur) return undefined;
    const next = { ...cur, ...patch };
    this.reports.set(auditId, next);
    return next;
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const dateOnly = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

const toAudit = (r: Record<string, unknown>): IaAudit => ({
  id: String(r['id']),
  title: String(r['title']),
  scope: String(r['scope']),
  controlId: strOrNull(r['control_id']),
  auditorId: String(r['auditor_id']),
  plannedFor: dateOnly(r['planned_for']),
  status: String(r['status']) as IaAudit['status'],
  createdAt: iso(r['created_at']),
  updatedAt: iso(r['updated_at']),
});
const toFinding = (r: Record<string, unknown>): Finding => ({
  id: String(r['id']),
  auditId: String(r['audit_id']),
  title: String(r['title']),
  severity: String(r['severity']) as Finding['severity'],
  status: String(r['status']) as Finding['status'],
  closedBy: strOrNull(r['closed_by']),
  createdAt: iso(r['created_at']),
  updatedAt: iso(r['updated_at']),
});
const toAction = (r: Record<string, unknown>): RemediationAction => ({
  id: String(r['id']),
  findingId: String(r['finding_id']),
  description: String(r['description']),
  ownerId: String(r['owner_id']),
  dueDate: dateOnly(r['due_date']),
  status: String(r['status']) as RemediationAction['status'],
  createdAt: iso(r['created_at']),
  updatedAt: iso(r['updated_at']),
});
const toReport = (r: Record<string, unknown>): AuditReport => ({
  auditId: String(r['audit_id']),
  body: String(r['body']),
  status: String(r['status']) as AuditReport['status'],
  draftedBy: String(r['drafted_by']),
  finalBy: strOrNull(r['final_by']),
  createdAt: iso(r['created_at']),
  updatedAt: iso(r['updated_at']),
});

export class PgInternalAuditStore implements InternalAuditStore {
  constructor(private readonly db: Queryable) {}

  async insertAudit(a: IaAudit): Promise<{ audit: IaAudit; created: boolean }> {
    const ins = await this.db.query(
      `INSERT INTO ia_audits (id, title, scope, control_id, auditor_id, planned_for, status, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT DO NOTHING RETURNING *`,
      [a.id, a.title, a.scope, a.controlId, a.auditorId, a.plannedFor, a.status, a.createdAt, a.updatedAt],
    );
    if (ins.rows[0]) return { audit: toAudit(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM ia_audits WHERE lower(title) = lower($1) AND planned_for = $2', [a.title, a.plannedFor]);
    return { audit: toAudit(ex.rows[0] ?? {}), created: false };
  }
  async getAudit(id: string): Promise<IaAudit | undefined> {
    const r = (await this.db.query('SELECT * FROM ia_audits WHERE id = $1', [id])).rows[0];
    return r ? toAudit(r) : undefined;
  }
  async updateAudit(id: string, patch: Partial<Pick<IaAudit, 'status' | 'updatedAt'>>): Promise<IaAudit | undefined> {
    const cur = await this.getAudit(id);
    if (!cur) return undefined;
    const n = { ...cur, ...patch };
    const r = (await this.db.query('UPDATE ia_audits SET status = $2, updated_at = $3 WHERE id = $1 RETURNING *', [id, n.status, n.updatedAt])).rows[0];
    return r ? toAudit(r) : undefined;
  }
  async listAudits(): Promise<IaAudit[]> {
    return (await this.db.query('SELECT * FROM ia_audits ORDER BY planned_for, id')).rows.map(toAudit);
  }
  async insertFinding(f: Finding): Promise<{ finding: Finding; created: boolean }> {
    const ins = await this.db.query(
      'INSERT INTO ia_findings (id, audit_id, title, severity, status, closed_by, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING RETURNING *',
      [f.id, f.auditId, f.title, f.severity, f.status, f.closedBy, f.createdAt, f.updatedAt],
    );
    if (ins.rows[0]) return { finding: toFinding(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM ia_findings WHERE audit_id = $1 AND lower(title) = lower($2)', [f.auditId, f.title]);
    return { finding: toFinding(ex.rows[0] ?? {}), created: false };
  }
  async getFinding(id: string): Promise<Finding | undefined> {
    const r = (await this.db.query('SELECT * FROM ia_findings WHERE id = $1', [id])).rows[0];
    return r ? toFinding(r) : undefined;
  }
  async updateFinding(id: string, patch: Partial<Pick<Finding, 'status' | 'closedBy' | 'updatedAt'>>): Promise<Finding | undefined> {
    const cur = await this.getFinding(id);
    if (!cur) return undefined;
    const n = { ...cur, ...patch };
    const r = (await this.db.query('UPDATE ia_findings SET status = $2, closed_by = $3, updated_at = $4 WHERE id = $1 RETURNING *', [id, n.status, n.closedBy, n.updatedAt])).rows[0];
    return r ? toFinding(r) : undefined;
  }
  async listFindings(auditId: string): Promise<Finding[]> {
    return (await this.db.query('SELECT * FROM ia_findings WHERE audit_id = $1 ORDER BY created_at, id', [auditId])).rows.map(toFinding);
  }
  async insertAction(a: RemediationAction): Promise<{ action: RemediationAction; created: boolean }> {
    const ins = await this.db.query(
      'INSERT INTO ia_actions (id, finding_id, description, owner_id, due_date, status, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING RETURNING *',
      [a.id, a.findingId, a.description, a.ownerId, a.dueDate, a.status, a.createdAt, a.updatedAt],
    );
    if (ins.rows[0]) return { action: toAction(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM ia_actions WHERE finding_id = $1 AND lower(description) = lower($2)', [a.findingId, a.description]);
    return { action: toAction(ex.rows[0] ?? {}), created: false };
  }
  async getAction(id: string): Promise<RemediationAction | undefined> {
    const r = (await this.db.query('SELECT * FROM ia_actions WHERE id = $1', [id])).rows[0];
    return r ? toAction(r) : undefined;
  }
  async updateAction(id: string, patch: Partial<Pick<RemediationAction, 'status' | 'updatedAt'>>): Promise<RemediationAction | undefined> {
    const cur = await this.getAction(id);
    if (!cur) return undefined;
    const n = { ...cur, ...patch };
    const r = (await this.db.query('UPDATE ia_actions SET status = $2, updated_at = $3 WHERE id = $1 RETURNING *', [id, n.status, n.updatedAt])).rows[0];
    return r ? toAction(r) : undefined;
  }
  async listActions(findingId: string): Promise<RemediationAction[]> {
    return (await this.db.query('SELECT * FROM ia_actions WHERE finding_id = $1 ORDER BY created_at, id', [findingId])).rows.map(toAction);
  }
  async listAllActions(): Promise<RemediationAction[]> {
    return (await this.db.query('SELECT * FROM ia_actions ORDER BY due_date, id')).rows.map(toAction);
  }
  async getReport(auditId: string): Promise<AuditReport | undefined> {
    const r = (await this.db.query('SELECT * FROM ia_reports WHERE audit_id = $1', [auditId])).rows[0];
    return r ? toReport(r) : undefined;
  }
  async insertReport(r: AuditReport): Promise<{ report: AuditReport; created: boolean }> {
    const ins = await this.db.query(
      'INSERT INTO ia_reports (audit_id, body, status, drafted_by, final_by, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING *',
      [r.auditId, r.body, r.status, r.draftedBy, r.finalBy, r.createdAt, r.updatedAt],
    );
    if (ins.rows[0]) return { report: toReport(ins.rows[0]), created: true };
    const ex = await this.getReport(r.auditId);
    return { report: ex ?? r, created: false };
  }
  async updateReport(auditId: string, patch: Partial<Pick<AuditReport, 'body' | 'status' | 'finalBy' | 'updatedAt'>>): Promise<AuditReport | undefined> {
    const cur = await this.getReport(auditId);
    if (!cur) return undefined;
    const n = { ...cur, ...patch };
    const r = (await this.db.query('UPDATE ia_reports SET body = $2, status = $3, final_by = $4, updated_at = $5 WHERE audit_id = $1 RETURNING *', [auditId, n.body, n.status, n.finalBy, n.updatedAt])).rows[0];
    return r ? toReport(r) : undefined;
  }
}
