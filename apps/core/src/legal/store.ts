import type { Queryable } from '../safety/counter-store.js';
import type { Contract, ContractStatus, Deviation, SignatureRequest, SignatureStatus } from './types.js';

export interface LegalStore {
  /** Zwraca istniejącą umowę o tym samym dedupKey zamiast tworzyć drugą. */
  insertContract(c: Contract): Promise<{ created: boolean; contract: Contract }>;
  getContract(id: string): Promise<Contract | null>;
  updateContract(id: string, patch: { body?: string; status?: ContractStatus; deviations?: Deviation[] }): Promise<void>;
  /** false gdy dla umowy jest już aktywny wniosek o podpis. */
  insertSignature(s: SignatureRequest): Promise<boolean>;
  getSignature(id: string): Promise<SignatureRequest | null>;
  decideSignature(id: string, status: Exclude<SignatureStatus, 'requested'>, by: string, atIso: string): Promise<void>;
}

export class InMemoryLegalStore implements LegalStore {
  readonly contracts = new Map<string, Contract>();
  readonly signatures = new Map<string, SignatureRequest>();

  async insertContract(c: Contract): Promise<{ created: boolean; contract: Contract }> {
    const dup = [...this.contracts.values()].find((x) => x.dedupKey === c.dedupKey);
    if (dup) return { created: false, contract: { ...dup } };
    this.contracts.set(c.id, { ...c, deviations: [...c.deviations] });
    return { created: true, contract: { ...c } };
  }
  async getContract(id: string): Promise<Contract | null> {
    const c = this.contracts.get(id);
    return c ? { ...c, deviations: [...c.deviations] } : null;
  }
  async updateContract(id: string, patch: { body?: string; status?: ContractStatus; deviations?: Deviation[] }): Promise<void> {
    const c = this.contracts.get(id);
    if (!c) throw new Error(`brak umowy ${id}`);
    this.contracts.set(id, { ...c, ...patch });
  }
  async insertSignature(s: SignatureRequest): Promise<boolean> {
    if ([...this.signatures.values()].some((x) => x.contractId === s.contractId && x.status === 'requested')) return false;
    this.signatures.set(s.id, { ...s });
    return true;
  }
  async getSignature(id: string): Promise<SignatureRequest | null> {
    const s = this.signatures.get(id);
    return s ? { ...s } : null;
  }
  async decideSignature(id: string, status: Exclude<SignatureStatus, 'requested'>, by: string, atIso: string): Promise<void> {
    const s = this.signatures.get(id);
    if (!s) throw new Error(`brak wniosku ${id}`);
    this.signatures.set(id, { ...s, status, decidedBy: by, decidedAt: atIso });
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const asContract = (r: Record<string, unknown>): Contract => ({
  id: String(r['id']),
  templateId: String(r['template_id']),
  dedupKey: String(r['dedup_key']),
  title: String(r['title']),
  body: String(r['body']),
  status: r['status'] as ContractStatus,
  authorKind: r['author_kind'] as Contract['authorKind'],
  authorId: String(r['author_id']),
  deviations: (typeof r['deviations'] === 'string' ? JSON.parse(r['deviations']) : r['deviations']) as Deviation[],
  createdAt: iso(r['created_at']),
});
const asSignature = (r: Record<string, unknown>): SignatureRequest => ({
  id: String(r['id']),
  contractId: String(r['contract_id']),
  requestedBy: String(r['requested_by']),
  status: r['status'] as SignatureStatus,
  decidedBy: r['decided_by'] === null || r['decided_by'] === undefined ? null : String(r['decided_by']),
  createdAt: iso(r['created_at']),
  decidedAt: r['decided_at'] === null || r['decided_at'] === undefined ? null : iso(r['decided_at']),
});

/** Implementacja Pg (migracje 0178-0179); testowana na atrapie Queryable, int na serwerze testowym. */
export class PgLegalStore implements LegalStore {
  constructor(private readonly db: Queryable) {}

  async insertContract(c: Contract): Promise<{ created: boolean; contract: Contract }> {
    const r = await this.db.query(
      `INSERT INTO legal_contracts (id, template_id, dedup_key, title, body, status, author_kind, author_id, deviations, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10) ON CONFLICT (dedup_key) DO NOTHING RETURNING *`,
      [c.id, c.templateId, c.dedupKey, c.title, c.body, c.status, c.authorKind, c.authorId, JSON.stringify(c.deviations), c.createdAt],
    );
    if (r.rows[0]) return { created: true, contract: asContract(r.rows[0]) };
    const ex = await this.db.query('SELECT * FROM legal_contracts WHERE dedup_key = $1', [c.dedupKey]);
    return { created: false, contract: asContract(ex.rows[0] as Record<string, unknown>) };
  }
  async getContract(id: string): Promise<Contract | null> {
    const r = await this.db.query('SELECT * FROM legal_contracts WHERE id = $1', [id]);
    return r.rows[0] ? asContract(r.rows[0]) : null;
  }
  async updateContract(id: string, patch: { body?: string; status?: ContractStatus; deviations?: Deviation[] }): Promise<void> {
    await this.db.query(
      'UPDATE legal_contracts SET body = COALESCE($2, body), status = COALESCE($3, status), deviations = COALESCE($4::jsonb, deviations) WHERE id = $1',
      [id, patch.body ?? null, patch.status ?? null, patch.deviations ? JSON.stringify(patch.deviations) : null],
    );
  }
  async insertSignature(s: SignatureRequest): Promise<boolean> {
    const r = await this.db.query(
      `INSERT INTO legal_signature_requests (id, contract_id, requested_by, status, created_at)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id`,
      [s.id, s.contractId, s.requestedBy, s.status, s.createdAt],
    );
    return r.rows.length > 0;
  }
  async getSignature(id: string): Promise<SignatureRequest | null> {
    const r = await this.db.query('SELECT * FROM legal_signature_requests WHERE id = $1', [id]);
    return r.rows[0] ? asSignature(r.rows[0]) : null;
  }
  async decideSignature(id: string, status: Exclude<SignatureStatus, 'requested'>, by: string, atIso: string): Promise<void> {
    await this.db.query(`UPDATE legal_signature_requests SET status = $2, decided_by = $3, decided_at = $4 WHERE id = $1 AND status = 'requested'`, [id, status, by, atIso]);
  }
}
