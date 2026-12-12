import type { Queryable } from '../safety/counter-store.js';
import type { Deadline, DeadlineStatus, Filing, FilingKind, FilingStatus } from './types.js';

export interface AuthorityStore {
  /** Idempotentnie po (kind, period, payloadSha256). */
  insertFiling(f: Filing): Promise<{ filing: Filing; created: boolean }>;
  getFiling(id: string): Promise<Filing | undefined>;
  updateFiling(id: string, patch: Partial<Pick<Filing, 'status' | 'intentId' | 'decidedBy' | 'decidedAt' | 'receiptRef'>>): Promise<Filing | undefined>;
  /** Idempotentnie po (kind, period). */
  upsertDeadline(d: Deadline): Promise<{ deadline: Deadline; created: boolean }>;
  markDeadlineFiled(kind: FilingKind, period: string, filingId: string): Promise<void>;
  listOpenDeadlines(): Promise<Deadline[]>;
}

export class InMemoryAuthorityStore implements AuthorityStore {
  readonly filings = new Map<string, Filing>();
  readonly deadlines = new Map<string, Deadline>();

  async insertFiling(f: Filing): Promise<{ filing: Filing; created: boolean }> {
    for (const e of this.filings.values()) {
      if (e.kind === f.kind && e.period === f.period && e.payloadSha256 === f.payloadSha256) return { filing: { ...e }, created: false };
    }
    this.filings.set(f.id, { ...f });
    return { filing: { ...f }, created: true };
  }
  async getFiling(id: string): Promise<Filing | undefined> {
    const f = this.filings.get(id);
    return f ? { ...f } : undefined;
  }
  async updateFiling(id: string, patch: Partial<Pick<Filing, 'status' | 'intentId' | 'decidedBy' | 'decidedAt' | 'receiptRef'>>): Promise<Filing | undefined> {
    const f = this.filings.get(id);
    if (!f) return undefined;
    const n = { ...f, ...patch };
    this.filings.set(id, n);
    return { ...n };
  }
  async upsertDeadline(d: Deadline): Promise<{ deadline: Deadline; created: boolean }> {
    for (const e of this.deadlines.values()) if (e.kind === d.kind && e.period === d.period) return { deadline: { ...e }, created: false };
    this.deadlines.set(d.id, { ...d });
    return { deadline: { ...d }, created: true };
  }
  async markDeadlineFiled(kind: FilingKind, period: string, filingId: string): Promise<void> {
    for (const [id, d] of this.deadlines) if (d.kind === kind && d.period === period) this.deadlines.set(id, { ...d, status: 'filed', filingId });
  }
  async listOpenDeadlines(): Promise<Deadline[]> {
    return [...this.deadlines.values()].filter((d) => d.status === 'open').sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));
const dateOnly = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

function toFiling(r: Record<string, unknown>): Filing {
  return {
    id: String(r['id']),
    kind: String(r['kind']) as FilingKind,
    period: String(r['period']),
    draftId: String(r['draft_id']),
    payloadSha256: String(r['payload_sha256']),
    entryCount: Number(r['entry_count']),
    status: String(r['status']) as FilingStatus,
    intentId: strOrNull(r['intent_id']),
    decidedBy: strOrNull(r['decided_by']),
    receiptRef: strOrNull(r['receipt_ref']),
    createdAt: iso(r['created_at']),
    decidedAt: isoOrNull(r['decided_at']),
  };
}

function toDeadline(r: Record<string, unknown>): Deadline {
  return {
    id: String(r['id']),
    kind: String(r['kind']) as FilingKind,
    period: String(r['period']),
    dueDate: dateOnly(r['due_date']),
    status: String(r['status']) as DeadlineStatus,
    filingId: strOrNull(r['filing_id']),
    createdAt: iso(r['created_at']),
  };
}

export class PgAuthorityStore implements AuthorityStore {
  constructor(private readonly db: Queryable) {}

  async insertFiling(f: Filing): Promise<{ filing: Filing; created: boolean }> {
    const ins = await this.db.query(
      `INSERT INTO authority_filings (id, kind, period, draft_id, payload_sha256, entry_count, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING RETURNING *`,
      [f.id, f.kind, f.period, f.draftId, f.payloadSha256, f.entryCount, f.status, f.createdAt],
    );
    if (ins.rows[0]) return { filing: toFiling(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM authority_filings WHERE kind = $1 AND period = $2 AND payload_sha256 = $3', [f.kind, f.period, f.payloadSha256]);
    return { filing: toFiling(ex.rows[0] ?? {}), created: false };
  }
  async getFiling(id: string): Promise<Filing | undefined> {
    const r = (await this.db.query('SELECT * FROM authority_filings WHERE id = $1', [id])).rows[0];
    return r ? toFiling(r) : undefined;
  }
  async updateFiling(id: string, patch: Partial<Pick<Filing, 'status' | 'intentId' | 'decidedBy' | 'decidedAt' | 'receiptRef'>>): Promise<Filing | undefined> {
    const cur = await this.getFiling(id);
    if (!cur) return undefined;
    const n = { ...cur, ...patch };
    await this.db.query('UPDATE authority_filings SET status = $2, intent_id = $3, decided_by = $4, decided_at = $5, receipt_ref = $6 WHERE id = $1', [id, n.status, n.intentId, n.decidedBy, n.decidedAt, n.receiptRef]);
    return n;
  }
  async upsertDeadline(d: Deadline): Promise<{ deadline: Deadline; created: boolean }> {
    const ins = await this.db.query(
      `INSERT INTO authority_deadlines (id, kind, period, due_date, status, created_at)
       VALUES ($1, $2, $3, $4, 'open', $5) ON CONFLICT (kind, period) DO NOTHING RETURNING *`,
      [d.id, d.kind, d.period, d.dueDate, d.createdAt],
    );
    if (ins.rows[0]) return { deadline: toDeadline(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM authority_deadlines WHERE kind = $1 AND period = $2', [d.kind, d.period]);
    return { deadline: toDeadline(ex.rows[0] ?? {}), created: false };
  }
  async markDeadlineFiled(kind: FilingKind, period: string, filingId: string): Promise<void> {
    await this.db.query("UPDATE authority_deadlines SET status = 'filed', filing_id = $3 WHERE kind = $1 AND period = $2", [kind, period, filingId]);
  }
  async listOpenDeadlines(): Promise<Deadline[]> {
    return (await this.db.query("SELECT * FROM authority_deadlines WHERE status = 'open' ORDER BY due_date")).rows.map(toDeadline);
  }
}
