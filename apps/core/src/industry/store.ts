import type { Queryable } from '../safety/counter-store.js';
import type { IndustryApplyLogEntry, IndustryId, IndustryMode, IndustrySelection } from './types.js';

export interface IndustryStore {
  getSelection(): Promise<IndustrySelection | undefined>;
  /** Singleton: jedna branza instancji. */
  saveSelection(s: IndustrySelection): Promise<void>;
  appendLog(e: IndustryApplyLogEntry): Promise<void>;
  listLog(): Promise<IndustryApplyLogEntry[]>;
}

export class InMemoryIndustryStore implements IndustryStore {
  selection: IndustrySelection | undefined;
  readonly log: IndustryApplyLogEntry[] = [];
  async getSelection(): Promise<IndustrySelection | undefined> {
    return this.selection;
  }
  async saveSelection(s: IndustrySelection): Promise<void> {
    this.selection = s;
  }
  async appendLog(e: IndustryApplyLogEntry): Promise<void> {
    this.log.push(e);
  }
  async listLog(): Promise<IndustryApplyLogEntry[]> {
    return [...this.log];
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

export class PgIndustryStore implements IndustryStore {
  constructor(private readonly db: Queryable) {}

  async getSelection(): Promise<IndustrySelection | undefined> {
    const r = (await this.db.query('SELECT industry, updated_at, updated_by FROM company_industry WHERE id = 1')).rows[0];
    return r ? { industry: String(r['industry']) as IndustryId, updatedAt: iso(r['updated_at']), updatedBy: String(r['updated_by']) } : undefined;
  }
  async saveSelection(s: IndustrySelection): Promise<void> {
    await this.db.query(
      `INSERT INTO company_industry (id, industry, updated_at, updated_by) VALUES (1, $1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET industry = EXCLUDED.industry, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`,
      [s.industry, s.updatedAt, s.updatedBy],
    );
  }
  async appendLog(e: IndustryApplyLogEntry): Promise<void> {
    await this.db.query('INSERT INTO industry_apply_log (id, industry, mode, departments_added, applied_at, applied_by) VALUES ($1, $2, $3, $4, $5, $6)', [
      e.id, e.industry, e.mode, e.departmentsAdded, e.appliedAt, e.appliedBy,
    ]);
  }
  async listLog(): Promise<IndustryApplyLogEntry[]> {
    const r = await this.db.query('SELECT id, industry, mode, departments_added, applied_at, applied_by FROM industry_apply_log ORDER BY applied_at, id');
    return r.rows.map((x) => ({
      id: String(x['id']),
      industry: String(x['industry']) as IndustryId,
      mode: String(x['mode']) as IndustryMode,
      departmentsAdded: Number(x['departments_added']),
      appliedAt: iso(x['applied_at']),
      appliedBy: String(x['applied_by']),
    }));
  }
}
