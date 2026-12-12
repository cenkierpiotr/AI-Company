import type { Queryable } from '../safety/counter-store.js';
import type { CompanyProfileState, DepartmentCode, DepartmentRow, ExternalSigner, ProfileId, SeedKind, SignerRole } from './types.js';

export interface ProfilesStore {
  getProfile(): Promise<CompanyProfileState | undefined>;
  /** Singleton: jeden profil instancji. */
  saveProfile(s: CompanyProfileState): Promise<void>;
  listDepartments(): Promise<DepartmentRow[]>;
  saveDepartment(d: DepartmentRow): Promise<void>;
  /** Idempotentnie: true gdy wpis seeda zapisano po raz pierwszy. */
  recordSeed(kind: SeedKind, key: string, nowIso: string): Promise<boolean>;
  /** Idempotentnie po personRef: ponowne dodanie aktywnego podpisujacego zwraca istniejacego. */
  insertSigner(s: ExternalSigner): Promise<{ signer: ExternalSigner; created: boolean }>;
  revokeSigner(personRef: string, nowIso: string): Promise<boolean>;
  listSigners(): Promise<ExternalSigner[]>;
}

export class InMemoryProfilesStore implements ProfilesStore {
  profile: CompanyProfileState | undefined;
  readonly departments = new Map<DepartmentCode, DepartmentRow>();
  readonly seeds = new Map<string, string>();
  readonly signers = new Map<string, ExternalSigner>();

  async getProfile(): Promise<CompanyProfileState | undefined> {
    return this.profile;
  }
  async saveProfile(s: CompanyProfileState): Promise<void> {
    this.profile = s;
  }
  async listDepartments(): Promise<DepartmentRow[]> {
    return [...this.departments.values()];
  }
  async saveDepartment(d: DepartmentRow): Promise<void> {
    this.departments.set(d.code, d);
  }
  async recordSeed(kind: SeedKind, key: string, nowIso: string): Promise<boolean> {
    const k = `${kind}:${key}`;
    if (this.seeds.has(k)) return false;
    this.seeds.set(k, nowIso);
    return true;
  }
  async insertSigner(s: ExternalSigner): Promise<{ signer: ExternalSigner; created: boolean }> {
    const cur = this.signers.get(s.personRef);
    if (cur && cur.revokedAt === null) return { signer: cur, created: false };
    this.signers.set(s.personRef, s);
    return { signer: s, created: true };
  }
  async revokeSigner(personRef: string, nowIso: string): Promise<boolean> {
    const cur = this.signers.get(personRef);
    if (!cur || cur.revokedAt !== null) return false;
    this.signers.set(personRef, { ...cur, revokedAt: nowIso });
    return true;
  }
  async listSigners(): Promise<ExternalSigner[]> {
    return [...this.signers.values()];
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

function toSigner(r: Record<string, unknown>): ExternalSigner {
  return { personRef: String(r['person_ref']), role: String(r['role']) as SignerRole, addedAt: iso(r['added_at']), addedBy: String(r['added_by']), revokedAt: r['revoked_at'] == null ? null : iso(r['revoked_at']) };
}

export class PgProfilesStore implements ProfilesStore {
  constructor(private readonly db: Queryable) {}

  async getProfile(): Promise<CompanyProfileState | undefined> {
    const r = (await this.db.query('SELECT profile, solo_mode, updated_at, updated_by FROM company_profile WHERE id = 1')).rows[0];
    return r ? { profile: String(r['profile']) as ProfileId, soloMode: r['solo_mode'] === true, updatedAt: iso(r['updated_at']), updatedBy: String(r['updated_by']) } : undefined;
  }
  async saveProfile(s: CompanyProfileState): Promise<void> {
    await this.db.query(
      `INSERT INTO company_profile (id, profile, solo_mode, updated_at, updated_by) VALUES (1, $1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET profile = EXCLUDED.profile, solo_mode = EXCLUDED.solo_mode, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`,
      [s.profile, s.soloMode, s.updatedAt, s.updatedBy],
    );
  }
  async listDepartments(): Promise<DepartmentRow[]> {
    const r = await this.db.query('SELECT code, enabled, core, updated_at, updated_by FROM department_registry ORDER BY code');
    return r.rows.map((x) => ({ code: String(x['code']) as DepartmentCode, enabled: x['enabled'] === true, core: x['core'] === true, updatedAt: iso(x['updated_at']), updatedBy: strOrNull(x['updated_by']) }));
  }
  async saveDepartment(d: DepartmentRow): Promise<void> {
    await this.db.query(
      `INSERT INTO department_registry (code, enabled, core, updated_at, updated_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (code) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`,
      [d.code, d.enabled, d.core, d.updatedAt, d.updatedBy],
    );
  }
  async recordSeed(kind: SeedKind, key: string, nowIso: string): Promise<boolean> {
    const r = await this.db.query('INSERT INTO profile_seed_log (item_kind, item_key, applied_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING item_key', [kind, key, nowIso]);
    return r.rows.length > 0;
  }
  async insertSigner(s: ExternalSigner): Promise<{ signer: ExternalSigner; created: boolean }> {
    const ins = await this.db.query(
      'INSERT INTO solo_external_signers (person_ref, role, added_at, added_by) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING *',
      [s.personRef, s.role, s.addedAt, s.addedBy],
    );
    if (ins.rows[0]) return { signer: toSigner(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM solo_external_signers WHERE person_ref = $1 AND revoked_at IS NULL', [s.personRef]);
    return { signer: toSigner(ex.rows[0] ?? {}), created: false };
  }
  async revokeSigner(personRef: string, nowIso: string): Promise<boolean> {
    const r = await this.db.query('UPDATE solo_external_signers SET revoked_at = $2 WHERE person_ref = $1 AND revoked_at IS NULL RETURNING person_ref', [personRef, nowIso]);
    return r.rows.length > 0;
  }
  async listSigners(): Promise<ExternalSigner[]> {
    return (await this.db.query('SELECT * FROM solo_external_signers ORDER BY added_at')).rows.map(toSigner);
  }
}
