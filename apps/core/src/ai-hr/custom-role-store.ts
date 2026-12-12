import type { Queryable } from '../safety/counter-store.js';
import type { CustomRoleProject, CustomRoleRequest } from './custom-role.js';

export type CustomRoleStatus = 'draft' | 'approved' | 'rejected';

export interface CustomRoleDraft {
  id: string;
  fingerprint: string;
  status: CustomRoleStatus;
  request: CustomRoleRequest;
  project: CustomRoleProject;
  source: 'llm' | 'template';
  warnings: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
}

export interface CustomRoleStore {
  findByFingerprint(fp: string): Promise<CustomRoleDraft | undefined>;
  get(id: string): Promise<CustomRoleDraft | undefined>;
  list(limit: number): Promise<CustomRoleDraft[]>;
  save(d: CustomRoleDraft): Promise<void>;
}

export class InMemoryCustomRoleStore implements CustomRoleStore {
  private readonly rows = new Map<string, CustomRoleDraft>();
  async findByFingerprint(fp: string): Promise<CustomRoleDraft | undefined> {
    const r = [...this.rows.values()].find((x) => x.fingerprint === fp);
    return r ? structuredClone(r) : undefined;
  }
  async get(id: string): Promise<CustomRoleDraft | undefined> {
    const r = this.rows.get(id);
    return r ? structuredClone(r) : undefined;
  }
  async list(limit: number): Promise<CustomRoleDraft[]> {
    return [...this.rows.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)).slice(0, limit).map((r) => structuredClone(r));
  }
  async save(d: CustomRoleDraft): Promise<void> {
    this.rows.set(d.id, structuredClone(d));
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const nul = (v: unknown): string | null => (v == null ? null : iso(v));
const COLS = 'id, fingerprint, status, request, project, source, warnings, created_by, created_at, updated_at, decided_by, decided_at, decision_reason';

function fromRow(r: Record<string, unknown>): CustomRoleDraft {
  return {
    id: String(r['id']),
    fingerprint: String(r['fingerprint']),
    status: String(r['status']) as CustomRoleStatus,
    request: r['request'] as CustomRoleRequest,
    project: r['project'] as CustomRoleProject,
    source: String(r['source']) as 'llm' | 'template',
    warnings: (r['warnings'] as string[] | null) ?? [],
    createdBy: String(r['created_by']),
    createdAt: iso(r['created_at']),
    updatedAt: iso(r['updated_at']),
    decidedBy: nul(r['decided_by']),
    decidedAt: nul(r['decided_at']),
    decisionReason: nul(r['decision_reason']),
  };
}

export class PgCustomRoleStore implements CustomRoleStore {
  constructor(private readonly db: Queryable) {}
  async findByFingerprint(fp: string): Promise<CustomRoleDraft | undefined> {
    const r = await this.db.query(`SELECT ${COLS} FROM ai_hr_custom_role_drafts WHERE fingerprint = $1`, [fp]);
    return r.rows[0] ? fromRow(r.rows[0]) : undefined;
  }
  async get(id: string): Promise<CustomRoleDraft | undefined> {
    const r = await this.db.query(`SELECT ${COLS} FROM ai_hr_custom_role_drafts WHERE id = $1`, [id]);
    return r.rows[0] ? fromRow(r.rows[0]) : undefined;
  }
  async list(limit: number): Promise<CustomRoleDraft[]> {
    const r = await this.db.query(`SELECT ${COLS} FROM ai_hr_custom_role_drafts ORDER BY created_at DESC, id LIMIT $1`, [limit]);
    return r.rows.map(fromRow);
  }
  async save(d: CustomRoleDraft): Promise<void> {
    await this.db.query(
      `INSERT INTO ai_hr_custom_role_drafts (${COLS}) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7::jsonb,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, updated_at = EXCLUDED.updated_at,
         decided_by = EXCLUDED.decided_by, decided_at = EXCLUDED.decided_at, decision_reason = EXCLUDED.decision_reason`,
      [d.id, d.fingerprint, d.status, JSON.stringify(d.request), JSON.stringify(d.project), d.source, JSON.stringify(d.warnings), d.createdBy, d.createdAt, d.updatedAt, d.decidedBy, d.decidedAt, d.decisionReason],
    );
  }
}
