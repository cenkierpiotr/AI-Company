import type { Queryable } from '../safety/counter-store.js';
import type { BrandKit, LetterheadTemplate, TemplateKind } from './types.js';

export interface BrandRepo {
  latestKit(): Promise<BrandKit | null>;
  insertKit(k: BrandKit): Promise<void>;
  insertTemplate(t: LetterheadTemplate): Promise<void>;
  getTemplate(id: string, version: number): Promise<LetterheadTemplate | null>;
  maxVersion(id: string): Promise<number>;
  /** Przejscie ze stanu pending; false gdy wiersz nie byl juz pending. */
  decideTemplate(id: string, version: number, status: 'approved' | 'rejected', by: string, at: Date): Promise<boolean>;
  /** Najwyzsza zatwierdzona wersja danego rodzaju. */
  activeTemplate(kind: TemplateKind): Promise<LetterheadTemplate | null>;
}

export class InMemoryBrandRepo implements BrandRepo {
  private readonly kits: BrandKit[] = [];
  private readonly tpls: LetterheadTemplate[] = [];
  async latestKit(): Promise<BrandKit | null> {
    return this.kits[this.kits.length - 1] ?? null;
  }
  async insertKit(k: BrandKit): Promise<void> {
    this.kits.push({ ...k });
  }
  async insertTemplate(t: LetterheadTemplate): Promise<void> {
    this.tpls.push({ ...t });
  }
  async getTemplate(id: string, version: number): Promise<LetterheadTemplate | null> {
    const t = this.tpls.find((x) => x.id === id && x.version === version);
    return t ? { ...t } : null;
  }
  async maxVersion(id: string): Promise<number> {
    return Math.max(0, ...this.tpls.filter((x) => x.id === id).map((x) => x.version));
  }
  async decideTemplate(id: string, version: number, status: 'approved' | 'rejected', by: string, at: Date): Promise<boolean> {
    const t = this.tpls.find((x) => x.id === id && x.version === version);
    if (!t || t.status !== 'pending') return false;
    t.status = status;
    t.approvedBy = by;
    t.decidedAt = at;
    return true;
  }
  async activeTemplate(kind: TemplateKind): Promise<LetterheadTemplate | null> {
    const a = this.tpls.filter((x) => x.kind === kind && x.status === 'approved').sort((p, q) => q.version - p.version)[0];
    return a ? { ...a } : null;
  }
}

const TCOLS = 'id, kind, version, html, status, requested_by, approved_by, created_at, decided_at';
const toTemplate = (x: Record<string, unknown>): LetterheadTemplate => ({
  id: String(x['id']), kind: x['kind'] as TemplateKind, version: Number(x['version']), html: String(x['html']),
  status: x['status'] as LetterheadTemplate['status'], requestedBy: String(x['requested_by']),
  approvedBy: x['approved_by'] === null ? null : String(x['approved_by']),
  createdAt: x['created_at'] as Date, decidedAt: (x['decided_at'] as Date | null) ?? null,
});

export class PgBrandRepo implements BrandRepo {
  constructor(private readonly db: Queryable) {}
  async latestKit(): Promise<BrandKit | null> {
    const r = await this.db.query(
      `SELECT version, company_name, company_line, contact_email, primary_color, logo_url, logo_bytes, updated_by, created_at
       FROM brand_kits ORDER BY version DESC LIMIT 1`);
    const x = r.rows[0];
    if (!x) return null;
    return {
      version: Number(x['version']), companyName: String(x['company_name']), companyLine: String(x['company_line']),
      contactEmail: String(x['contact_email']), primaryColor: String(x['primary_color']),
      ...(x['logo_url'] ? { logoUrl: String(x['logo_url']) } : {}),
      ...(x['logo_bytes'] !== null && x['logo_bytes'] !== undefined ? { logoBytes: Number(x['logo_bytes']) } : {}),
      updatedBy: String(x['updated_by']), createdAt: x['created_at'] as Date,
    };
  }
  async insertKit(k: BrandKit): Promise<void> {
    await this.db.query(
      `INSERT INTO brand_kits (version, company_name, company_line, contact_email, primary_color, logo_url, logo_bytes, updated_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [k.version, k.companyName, k.companyLine, k.contactEmail, k.primaryColor, k.logoUrl ?? null, k.logoBytes ?? null, k.updatedBy, k.createdAt]);
  }
  async insertTemplate(t: LetterheadTemplate): Promise<void> {
    await this.db.query(
      `INSERT INTO letterhead_templates (id, kind, version, html, status, requested_by, created_at)
       VALUES ($1, $2, $3, $4, 'pending', $5, $6)`,
      [t.id, t.kind, t.version, t.html, t.requestedBy, t.createdAt]);
  }
  async getTemplate(id: string, version: number): Promise<LetterheadTemplate | null> {
    const r = await this.db.query(`SELECT ${TCOLS} FROM letterhead_templates WHERE id = $1 AND version = $2`, [id, version]);
    return r.rows[0] ? toTemplate(r.rows[0]) : null;
  }
  async maxVersion(id: string): Promise<number> {
    const r = await this.db.query('SELECT COALESCE(MAX(version), 0) AS v FROM letterhead_templates WHERE id = $1', [id]);
    return Number(r.rows[0]?.['v'] ?? 0);
  }
  async decideTemplate(id: string, version: number, status: 'approved' | 'rejected', by: string, at: Date): Promise<boolean> {
    const r = await this.db.query(
      `UPDATE letterhead_templates SET status = $3, approved_by = $4, decided_at = $5
       WHERE id = $1 AND version = $2 AND status = 'pending' RETURNING id`, [id, version, status, by, at]);
    return r.rows.length > 0;
  }
  async activeTemplate(kind: TemplateKind): Promise<LetterheadTemplate | null> {
    const r = await this.db.query(
      `SELECT ${TCOLS} FROM letterhead_templates WHERE kind = $1 AND status = 'approved' ORDER BY version DESC LIMIT 1`, [kind]);
    return r.rows[0] ? toTemplate(r.rows[0]) : null;
  }
}
