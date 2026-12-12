import type { Queryable } from '../safety/counter-store.js';
import type { Risk, RiskAppetite, RiskCategory, RiskLink, RiskLinkKind } from './types.js';

type RiskPatch = Partial<Pick<Risk, 'likelihood' | 'impact' | 'score' | 'status' | 'treatment' | 'decidedBy' | 'updatedAt'>>;

export interface RiskStore {
  /** Idempotentnie po (ownerId, kategoria, tytul bez wielkosci liter): dubel zwraca istniejace ryzyko. */
  insertRisk(r: Risk): Promise<{ risk: Risk; created: boolean }>;
  getRisk(id: string): Promise<Risk | undefined>;
  updateRisk(id: string, patch: RiskPatch): Promise<Risk | undefined>;
  listRisks(): Promise<Risk[]>;
  setAppetite(a: RiskAppetite): Promise<void>;
  listAppetite(): Promise<RiskAppetite[]>;
  insertLink(l: RiskLink): Promise<{ link: RiskLink; created: boolean }>;
  listLinks(riskId: string): Promise<RiskLink[]>;
  /** Ryzyka powiazane z danym obiektem (np. wszystkie ryzyka projektu). */
  risksByRef(kind: RiskLinkKind, refId: string): Promise<string[]>;
}

const norm = (s: string): string => s.trim().toLowerCase();

export class InMemoryRiskStore implements RiskStore {
  readonly risks = new Map<string, Risk>();
  readonly appetite = new Map<RiskCategory, RiskAppetite>();
  readonly links: RiskLink[] = [];

  async insertRisk(r: Risk): Promise<{ risk: Risk; created: boolean }> {
    const dup = [...this.risks.values()].find((x) => x.ownerId === r.ownerId && x.category === r.category && norm(x.title) === norm(r.title));
    if (dup) return { risk: dup, created: false };
    this.risks.set(r.id, r);
    return { risk: r, created: true };
  }
  async getRisk(id: string): Promise<Risk | undefined> {
    return this.risks.get(id);
  }
  async updateRisk(id: string, patch: RiskPatch): Promise<Risk | undefined> {
    const cur = this.risks.get(id);
    if (!cur) return undefined;
    const next = { ...cur, ...patch };
    this.risks.set(id, next);
    return next;
  }
  async listRisks(): Promise<Risk[]> {
    return [...this.risks.values()];
  }
  async setAppetite(a: RiskAppetite): Promise<void> {
    this.appetite.set(a.category, a);
  }
  async listAppetite(): Promise<RiskAppetite[]> {
    return [...this.appetite.values()];
  }
  async insertLink(l: RiskLink): Promise<{ link: RiskLink; created: boolean }> {
    const dup = this.links.find((x) => x.riskId === l.riskId && x.kind === l.kind && x.refId === l.refId);
    if (dup) return { link: dup, created: false };
    this.links.push(l);
    return { link: l, created: true };
  }
  async listLinks(riskId: string): Promise<RiskLink[]> {
    return this.links.filter((l) => l.riskId === riskId);
  }
  async risksByRef(kind: RiskLinkKind, refId: string): Promise<string[]> {
    return this.links.filter((l) => l.kind === kind && l.refId === refId).map((l) => l.riskId);
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

const toRisk = (r: Record<string, unknown>): Risk => ({
  id: String(r['id']),
  title: String(r['title']),
  category: String(r['category']) as Risk['category'],
  ownerId: String(r['owner_id']),
  likelihood: numOrNull(r['likelihood']),
  impact: numOrNull(r['impact']),
  score: numOrNull(r['score']),
  status: String(r['status']) as Risk['status'],
  treatment: strOrNull(r['treatment']) as Risk['treatment'],
  decidedBy: strOrNull(r['decided_by']),
  createdAt: iso(r['created_at']),
  updatedAt: iso(r['updated_at']),
});
const toLink = (r: Record<string, unknown>): RiskLink => ({ riskId: String(r['risk_id']), kind: String(r['kind']) as RiskLinkKind, refId: String(r['ref_id']), createdAt: iso(r['created_at']) });

export class PgRiskStore implements RiskStore {
  constructor(private readonly db: Queryable) {}

  async insertRisk(r: Risk): Promise<{ risk: Risk; created: boolean }> {
    const ins = await this.db.query(
      `INSERT INTO risk_register (id, title, category, owner_id, status, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT DO NOTHING RETURNING *`,
      [r.id, r.title, r.category, r.ownerId, r.status, r.createdAt, r.updatedAt],
    );
    if (ins.rows[0]) return { risk: toRisk(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM risk_register WHERE owner_id = $1 AND category = $2 AND lower(title) = lower($3)', [r.ownerId, r.category, r.title]);
    return { risk: toRisk(ex.rows[0] ?? {}), created: false };
  }
  async getRisk(id: string): Promise<Risk | undefined> {
    const r = (await this.db.query('SELECT * FROM risk_register WHERE id = $1', [id])).rows[0];
    return r ? toRisk(r) : undefined;
  }
  async updateRisk(id: string, patch: RiskPatch): Promise<Risk | undefined> {
    const cur = await this.getRisk(id);
    if (!cur) return undefined;
    const n = { ...cur, ...patch };
    const r = (
      await this.db.query('UPDATE risk_register SET likelihood = $2, impact = $3, status = $4, treatment = $5, decided_by = $6, updated_at = $7 WHERE id = $1 RETURNING *', [
        id,
        n.likelihood,
        n.impact,
        n.status,
        n.treatment,
        n.decidedBy,
        n.updatedAt,
      ])
    ).rows[0];
    return r ? toRisk(r) : undefined;
  }
  async listRisks(): Promise<Risk[]> {
    return (await this.db.query('SELECT * FROM risk_register ORDER BY created_at, id')).rows.map(toRisk);
  }
  async setAppetite(a: RiskAppetite): Promise<void> {
    await this.db.query('INSERT INTO risk_appetite (category, max_score, set_by, set_at) VALUES ($1, $2, $3, $4) ON CONFLICT (category) DO UPDATE SET max_score = $2, set_by = $3, set_at = $4', [
      a.category,
      a.maxScore,
      a.setBy,
      a.setAt,
    ]);
  }
  async listAppetite(): Promise<RiskAppetite[]> {
    return (await this.db.query('SELECT * FROM risk_appetite ORDER BY category')).rows.map((r) => ({
      category: String(r['category']) as RiskCategory,
      maxScore: Number(r['max_score']),
      setBy: String(r['set_by']),
      setAt: iso(r['set_at']),
    }));
  }
  async insertLink(l: RiskLink): Promise<{ link: RiskLink; created: boolean }> {
    const ins = await this.db.query('INSERT INTO risk_links (risk_id, kind, ref_id, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING *', [l.riskId, l.kind, l.refId, l.createdAt]);
    if (ins.rows[0]) return { link: toLink(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM risk_links WHERE risk_id = $1 AND kind = $2 AND ref_id = $3', [l.riskId, l.kind, l.refId]);
    return { link: toLink(ex.rows[0] ?? {}), created: false };
  }
  async listLinks(riskId: string): Promise<RiskLink[]> {
    return (await this.db.query('SELECT * FROM risk_links WHERE risk_id = $1 ORDER BY kind, ref_id', [riskId])).rows.map(toLink);
  }
  async risksByRef(kind: RiskLinkKind, refId: string): Promise<string[]> {
    return (await this.db.query('SELECT risk_id FROM risk_links WHERE kind = $1 AND ref_id = $2 ORDER BY risk_id', [kind, refId])).rows.map((r) => String(r['risk_id']));
  }
}
