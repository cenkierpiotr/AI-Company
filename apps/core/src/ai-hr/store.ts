import type { Queryable } from '../safety/counter-store.js';
import type { RoleDraftContent, SipocInterview } from './sipoc.js';

export type RoleDraftStatus = 'draft' | 'pending_approval' | 'hired';

export interface RoleDraft {
  id: string;
  fingerprint: string;
  status: RoleDraftStatus;
  interview: SipocInterview;
  content: RoleDraftContent;
  /** Zespol docelowy (opcjonalny), przypisanie po zatrudnieniu. */
  teamId: string | null;
  /** Deterministyczny identyfikator intencji w inboxie (ustawiany przy prosbie o zatrudnienie). */
  intentId: string | null;
  hiredIdentityId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface RoleDraftStore {
  findByFingerprint(fp: string): Promise<RoleDraft | undefined>;
  get(id: string): Promise<RoleDraft | undefined>;
  list(limit: number): Promise<RoleDraft[]>;
  save(d: RoleDraft): Promise<void>;
}

export class InMemoryRoleDraftStore implements RoleDraftStore {
  private readonly rows = new Map<string, RoleDraft>();
  async findByFingerprint(fp: string): Promise<RoleDraft | undefined> {
    return [...this.rows.values()].find((r) => r.fingerprint === fp);
  }
  async get(id: string): Promise<RoleDraft | undefined> {
    const r = this.rows.get(id);
    return r ? structuredClone(r) : undefined;
  }
  async list(limit: number): Promise<RoleDraft[]> {
    return [...this.rows.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)).slice(0, limit).map((r) => structuredClone(r));
  }
  async save(d: RoleDraft): Promise<void> {
    this.rows.set(d.id, structuredClone(d));
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const COLS = 'id, fingerprint, status, interview, content, team_id, intent_id, hired_identity_id, created_by, created_at, updated_at';

function fromRow(r: Record<string, unknown>): RoleDraft {
  return {
    id: String(r['id']),
    fingerprint: String(r['fingerprint']),
    status: String(r['status']) as RoleDraftStatus,
    interview: r['interview'] as SipocInterview,
    content: r['content'] as RoleDraftContent,
    teamId: r['team_id'] == null ? null : String(r['team_id']),
    intentId: r['intent_id'] == null ? null : String(r['intent_id']),
    hiredIdentityId: r['hired_identity_id'] == null ? null : String(r['hired_identity_id']),
    createdBy: String(r['created_by']),
    createdAt: iso(r['created_at']),
    updatedAt: iso(r['updated_at']),
  };
}

export class PgRoleDraftStore implements RoleDraftStore {
  constructor(private readonly db: Queryable) {}
  async findByFingerprint(fp: string): Promise<RoleDraft | undefined> {
    const r = await this.db.query(`SELECT ${COLS} FROM ai_hr_role_drafts WHERE fingerprint = $1`, [fp]);
    return r.rows[0] ? fromRow(r.rows[0]) : undefined;
  }
  async get(id: string): Promise<RoleDraft | undefined> {
    const r = await this.db.query(`SELECT ${COLS} FROM ai_hr_role_drafts WHERE id = $1`, [id]);
    return r.rows[0] ? fromRow(r.rows[0]) : undefined;
  }
  async list(limit: number): Promise<RoleDraft[]> {
    const r = await this.db.query(`SELECT ${COLS} FROM ai_hr_role_drafts ORDER BY created_at DESC, id LIMIT $1`, [limit]);
    return r.rows.map(fromRow);
  }
  async save(d: RoleDraft): Promise<void> {
    await this.db.query(
      `INSERT INTO ai_hr_role_drafts (${COLS}) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, team_id = EXCLUDED.team_id, intent_id = EXCLUDED.intent_id,
         hired_identity_id = EXCLUDED.hired_identity_id, updated_at = EXCLUDED.updated_at`,
      [d.id, d.fingerprint, d.status, JSON.stringify(d.interview), JSON.stringify(d.content), d.teamId, d.intentId, d.hiredIdentityId, d.createdBy, d.createdAt, d.updatedAt],
    );
  }
}
