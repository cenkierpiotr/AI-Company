import type { Queryable } from '../safety/counter-store.js';
import type { Control, ControlRiskLink, ControlTest } from './types.js';

type ControlPatch = Partial<Pick<Control, 'status' | 'approvedBy' | 'updatedAt'>>;

export interface ControlsStore {
  /** Idempotentnie po (ownerId, tytul bez wielkosci liter). */
  insertControl(c: Control): Promise<{ control: Control; created: boolean }>;
  getControl(id: string): Promise<Control | undefined>;
  updateControl(id: string, patch: ControlPatch): Promise<Control | undefined>;
  listControls(): Promise<Control[]>;
  insertTest(t: ControlTest): Promise<void>;
  /** Testy kontroli od najnowszego. */
  listTests(controlId: string): Promise<ControlTest[]>;
  insertLink(l: ControlRiskLink): Promise<{ link: ControlRiskLink; created: boolean }>;
  linksForRisk(riskId: string): Promise<string[]>;
  linksForControl(controlId: string): Promise<string[]>;
}

const norm = (s: string): string => s.trim().toLowerCase();

export class InMemoryControlsStore implements ControlsStore {
  readonly controls = new Map<string, Control>();
  readonly tests: ControlTest[] = [];
  readonly links: ControlRiskLink[] = [];

  async insertControl(c: Control): Promise<{ control: Control; created: boolean }> {
    const dup = [...this.controls.values()].find((x) => x.ownerId === c.ownerId && norm(x.title) === norm(c.title));
    if (dup) return { control: dup, created: false };
    this.controls.set(c.id, c);
    return { control: c, created: true };
  }
  async getControl(id: string): Promise<Control | undefined> {
    return this.controls.get(id);
  }
  async updateControl(id: string, patch: ControlPatch): Promise<Control | undefined> {
    const cur = this.controls.get(id);
    if (!cur) return undefined;
    const next = { ...cur, ...patch };
    this.controls.set(id, next);
    return next;
  }
  async listControls(): Promise<Control[]> {
    return [...this.controls.values()];
  }
  async insertTest(t: ControlTest): Promise<void> {
    this.tests.push(t);
  }
  async listTests(controlId: string): Promise<ControlTest[]> {
    return this.tests.filter((t) => t.controlId === controlId).sort((a, b) => (a.testedAt < b.testedAt ? 1 : a.testedAt > b.testedAt ? -1 : 0));
  }
  async insertLink(l: ControlRiskLink): Promise<{ link: ControlRiskLink; created: boolean }> {
    const dup = this.links.find((x) => x.controlId === l.controlId && x.riskId === l.riskId);
    if (dup) return { link: dup, created: false };
    this.links.push(l);
    return { link: l, created: true };
  }
  async linksForRisk(riskId: string): Promise<string[]> {
    return this.links.filter((l) => l.riskId === riskId).map((l) => l.controlId);
  }
  async linksForControl(controlId: string): Promise<string[]> {
    return this.links.filter((l) => l.controlId === controlId).map((l) => l.riskId);
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const toControl = (r: Record<string, unknown>): Control => ({
  id: String(r['id']),
  title: String(r['title']),
  objective: String(r['objective']),
  ownerId: String(r['owner_id']),
  kind: String(r['kind']) as Control['kind'],
  frequency: String(r['frequency']) as Control['frequency'],
  status: String(r['status']) as Control['status'],
  approvedBy: strOrNull(r['approved_by']),
  createdAt: iso(r['created_at']),
  updatedAt: iso(r['updated_at']),
});
const toTest = (r: Record<string, unknown>): ControlTest => ({
  id: String(r['id']),
  controlId: String(r['control_id']),
  result: String(r['result']) as ControlTest['result'],
  testedBy: String(r['tested_by']),
  testedAt: iso(r['tested_at']),
  evidenceRef: strOrNull(r['evidence_ref']),
});

export class PgControlsStore implements ControlsStore {
  constructor(private readonly db: Queryable) {}

  async insertControl(c: Control): Promise<{ control: Control; created: boolean }> {
    const ins = await this.db.query(
      `INSERT INTO controls (id, title, objective, owner_id, kind, frequency, status, approved_by, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT DO NOTHING RETURNING *`,
      [c.id, c.title, c.objective, c.ownerId, c.kind, c.frequency, c.status, c.approvedBy, c.createdAt, c.updatedAt],
    );
    if (ins.rows[0]) return { control: toControl(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM controls WHERE owner_id = $1 AND lower(title) = lower($2)', [c.ownerId, c.title]);
    return { control: toControl(ex.rows[0] ?? {}), created: false };
  }
  async getControl(id: string): Promise<Control | undefined> {
    const r = (await this.db.query('SELECT * FROM controls WHERE id = $1', [id])).rows[0];
    return r ? toControl(r) : undefined;
  }
  async updateControl(id: string, patch: ControlPatch): Promise<Control | undefined> {
    const cur = await this.getControl(id);
    if (!cur) return undefined;
    const n = { ...cur, ...patch };
    const r = (await this.db.query('UPDATE controls SET status = $2, approved_by = $3, updated_at = $4 WHERE id = $1 RETURNING *', [id, n.status, n.approvedBy, n.updatedAt])).rows[0];
    return r ? toControl(r) : undefined;
  }
  async listControls(): Promise<Control[]> {
    return (await this.db.query('SELECT * FROM controls ORDER BY created_at, id')).rows.map(toControl);
  }
  async insertTest(t: ControlTest): Promise<void> {
    await this.db.query('INSERT INTO control_tests (id, control_id, result, tested_by, tested_at, evidence_ref) VALUES ($1, $2, $3, $4, $5, $6)', [t.id, t.controlId, t.result, t.testedBy, t.testedAt, t.evidenceRef]);
  }
  async listTests(controlId: string): Promise<ControlTest[]> {
    return (await this.db.query('SELECT * FROM control_tests WHERE control_id = $1 ORDER BY tested_at DESC, id', [controlId])).rows.map(toTest);
  }
  async insertLink(l: ControlRiskLink): Promise<{ link: ControlRiskLink; created: boolean }> {
    const ins = await this.db.query('INSERT INTO control_risk_links (control_id, risk_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING *', [l.controlId, l.riskId, l.createdAt]);
    if (ins.rows[0]) return { link: { controlId: l.controlId, riskId: l.riskId, createdAt: iso(ins.rows[0]['created_at']) }, created: true };
    const ex = await this.db.query('SELECT * FROM control_risk_links WHERE control_id = $1 AND risk_id = $2', [l.controlId, l.riskId]);
    return { link: { controlId: l.controlId, riskId: l.riskId, createdAt: iso(ex.rows[0]?.['created_at']) }, created: false };
  }
  async linksForRisk(riskId: string): Promise<string[]> {
    return (await this.db.query('SELECT control_id FROM control_risk_links WHERE risk_id = $1 ORDER BY control_id', [riskId])).rows.map((r) => String(r['control_id']));
  }
  async linksForControl(controlId: string): Promise<string[]> {
    return (await this.db.query('SELECT risk_id FROM control_risk_links WHERE control_id = $1 ORDER BY risk_id', [controlId])).rows.map((r) => String(r['risk_id']));
  }
}
