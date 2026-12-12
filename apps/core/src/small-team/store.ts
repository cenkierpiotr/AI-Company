import type { Queryable } from '../safety/counter-store.js';
import type { OfficeRoleCode, SmallTeamPresetId } from './catalog.js';

export interface SmallTeamApplication {
  id: string;
  fingerprint: string;
  preset: SmallTeamPresetId;
  /** Odpowiedzi kreatora (tak/nie) albo null, gdy zastosowano caly preset. */
  answers: Record<string, boolean> | null;
  roleCodes: OfficeRoleCode[];
  hrDraftIds: string[];
  appliedBy: string;
  appliedAt: string;
}

export interface SmallTeamStore {
  findByFingerprint(fp: string): Promise<SmallTeamApplication | undefined>;
  save(a: SmallTeamApplication): Promise<void>;
}

export class InMemorySmallTeamStore implements SmallTeamStore {
  private readonly rows = new Map<string, SmallTeamApplication>();
  async findByFingerprint(fp: string): Promise<SmallTeamApplication | undefined> {
    const r = this.rows.get(fp);
    return r ? structuredClone(r) : undefined;
  }
  async save(a: SmallTeamApplication): Promise<void> {
    if (!this.rows.has(a.fingerprint)) this.rows.set(a.fingerprint, structuredClone(a));
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const COLS = 'id, fingerprint, preset, answers, role_codes, hr_draft_ids, applied_by, applied_at';

function fromRow(r: Record<string, unknown>): SmallTeamApplication {
  return {
    id: String(r['id']),
    fingerprint: String(r['fingerprint']),
    preset: String(r['preset']) as SmallTeamPresetId,
    answers: (r['answers'] as Record<string, boolean> | null) ?? null,
    roleCodes: r['role_codes'] as OfficeRoleCode[],
    hrDraftIds: r['hr_draft_ids'] as string[],
    appliedBy: String(r['applied_by']),
    appliedAt: iso(r['applied_at']),
  };
}

export class PgSmallTeamStore implements SmallTeamStore {
  constructor(private readonly db: Queryable) {}
  async findByFingerprint(fp: string): Promise<SmallTeamApplication | undefined> {
    const r = await this.db.query(`SELECT ${COLS} FROM small_team_applications WHERE fingerprint = $1`, [fp]);
    return r.rows[0] ? fromRow(r.rows[0]) : undefined;
  }
  async save(a: SmallTeamApplication): Promise<void> {
    await this.db.query(
      `INSERT INTO small_team_applications (${COLS}) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb,$7,$8) ON CONFLICT (fingerprint) DO NOTHING`,
      [a.id, a.fingerprint, a.preset, a.answers === null ? null : JSON.stringify(a.answers), JSON.stringify(a.roleCodes), JSON.stringify(a.hrDraftIds), a.appliedBy, a.appliedAt],
    );
  }
}
