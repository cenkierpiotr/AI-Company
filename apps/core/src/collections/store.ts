import type { Queryable } from '../safety/counter-store.js';
import type { BankMatch, DraftStatus, DunningDraft, DunningStep, Receivable, ReceivableStatus, Settlement, SettlementStatus } from './types.js';

export interface CollectionsStore {
  insertReceivable(r: Receivable): Promise<boolean>;
  getReceivable(id: string): Promise<Receivable | null>;
  listOpen(): Promise<Receivable[]>;
  updateReceivable(id: string, patch: { balanceMinor?: number; status?: ReceivableStatus }): Promise<void>;
  /** false gdy tx juz zapisana (idempotencja wplaty). */
  insertMatch(m: BankMatch): Promise<boolean>;
  getMatch(txId: string): Promise<BankMatch | null>;
  matchesFor(receivableId: string): Promise<BankMatch[]>;
  updateMatch(txId: string, status: BankMatch['status']): Promise<void>;
  /** false gdy szkic tego kroku juz istnieje (idempotencja). */
  insertDraft(d: DunningDraft): Promise<boolean>;
  draftsFor(receivableId: string): Promise<DunningDraft[]>;
  setDraftStatus(id: string, status: DraftStatus): Promise<void>;
  /** false gdy dla nalezosci jest juz aktywna (proposed/approved) ugoda. */
  insertSettlement(s: Settlement): Promise<boolean>;
  getSettlement(id: string): Promise<Settlement | null>;
  decideSettlement(id: string, status: Exclude<SettlementStatus, 'proposed'>, by: string, atIso: string): Promise<void>;
}

export class InMemoryCollectionsStore implements CollectionsStore {
  readonly receivables = new Map<string, Receivable>();
  readonly matches = new Map<string, BankMatch>();
  readonly drafts = new Map<string, DunningDraft>();
  readonly settlements = new Map<string, Settlement>();

  async insertReceivable(r: Receivable): Promise<boolean> {
    if (this.receivables.has(r.id) || [...this.receivables.values()].some((x) => x.invoiceNumber === r.invoiceNumber)) return false;
    this.receivables.set(r.id, { ...r });
    return true;
  }
  async getReceivable(id: string): Promise<Receivable | null> {
    const r = this.receivables.get(id);
    return r ? { ...r } : null;
  }
  async listOpen(): Promise<Receivable[]> {
    return [...this.receivables.values()].filter((r) => r.status !== 'settled').map((r) => ({ ...r }));
  }
  async updateReceivable(id: string, patch: { balanceMinor?: number; status?: ReceivableStatus }): Promise<void> {
    const r = this.receivables.get(id);
    if (!r) throw new Error(`brak naleznosci ${id}`);
    this.receivables.set(id, { ...r, ...patch });
  }
  async insertMatch(m: BankMatch): Promise<boolean> {
    if (this.matches.has(m.txId)) return false;
    this.matches.set(m.txId, { ...m });
    return true;
  }
  async getMatch(txId: string): Promise<BankMatch | null> {
    const m = this.matches.get(txId);
    return m ? { ...m } : null;
  }
  async matchesFor(receivableId: string): Promise<BankMatch[]> {
    return [...this.matches.values()].filter((m) => m.receivableId === receivableId).map((m) => ({ ...m }));
  }
  async updateMatch(txId: string, status: BankMatch['status']): Promise<void> {
    const m = this.matches.get(txId);
    if (m) this.matches.set(txId, { ...m, status });
  }
  async insertDraft(d: DunningDraft): Promise<boolean> {
    if ([...this.drafts.values()].some((x) => x.receivableId === d.receivableId && x.step === d.step)) return false;
    this.drafts.set(d.id, { ...d });
    return true;
  }
  async draftsFor(receivableId: string): Promise<DunningDraft[]> {
    return [...this.drafts.values()].filter((d) => d.receivableId === receivableId).map((d) => ({ ...d }));
  }
  async setDraftStatus(id: string, status: DraftStatus): Promise<void> {
    const d = this.drafts.get(id);
    if (d) this.drafts.set(id, { ...d, status });
  }
  async insertSettlement(s: Settlement): Promise<boolean> {
    if ([...this.settlements.values()].some((x) => x.receivableId === s.receivableId && (x.status === 'proposed' || x.status === 'approved'))) return false;
    this.settlements.set(s.id, { ...s, installments: s.installments.map((i) => ({ ...i })) });
    return true;
  }
  async getSettlement(id: string): Promise<Settlement | null> {
    const s = this.settlements.get(id);
    return s ? { ...s } : null;
  }
  async decideSettlement(id: string, status: Exclude<SettlementStatus, 'proposed'>, by: string, atIso: string): Promise<void> {
    const s = this.settlements.get(id);
    if (!s) throw new Error(`brak ugody ${id}`);
    this.settlements.set(id, { ...s, status, decidedBy: by, decidedAt: atIso });
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const day = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const asReceivable = (r: Record<string, unknown>): Receivable => ({
  id: String(r['id']),
  debtorRef: String(r['debtor_ref']),
  invoiceNumber: String(r['invoice_number']),
  amountMinor: Number(r['amount_minor']),
  balanceMinor: Number(r['balance_minor']),
  dueDate: day(r['due_date']),
  status: r['status'] as ReceivableStatus,
  createdAt: iso(r['created_at']),
});
const asMatch = (r: Record<string, unknown>): BankMatch => ({
  txId: String(r['tx_id']),
  receivableId: r['receivable_id'] === null ? null : String(r['receivable_id']),
  amountMinor: Number(r['amount_minor']),
  status: r['status'] as BankMatch['status'],
  receivedAt: iso(r['received_at']),
});
const asDraft = (r: Record<string, unknown>): DunningDraft => ({
  id: String(r['id']),
  receivableId: String(r['receivable_id']),
  step: r['step'] as DunningStep,
  status: r['status'] as DraftStatus,
  body: String(r['body']),
  createdAt: iso(r['created_at']),
});
const asSettlement = (r: Record<string, unknown>): Settlement => ({
  id: String(r['id']),
  receivableId: String(r['receivable_id']),
  status: r['status'] as SettlementStatus,
  installments: (typeof r['installments'] === 'string' ? JSON.parse(r['installments']) : r['installments']) as Settlement['installments'],
  proposedBy: String(r['proposed_by']),
  decidedBy: r['decided_by'] === null || r['decided_by'] === undefined ? null : String(r['decided_by']),
  createdAt: iso(r['created_at']),
  decidedAt: r['decided_at'] === null || r['decided_at'] === undefined ? null : iso(r['decided_at']),
});

/** Implementacja Pg (migracje 0176-0177); testowana na atrapie Queryable, int na serwerze testowym. */
export class PgCollectionsStore implements CollectionsStore {
  constructor(private readonly db: Queryable) {}

  async insertReceivable(r: Receivable): Promise<boolean> {
    const res = await this.db.query(
      `INSERT INTO receivables (id, debtor_ref, invoice_number, amount_minor, balance_minor, due_date, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING RETURNING id`,
      [r.id, r.debtorRef, r.invoiceNumber, r.amountMinor, r.balanceMinor, r.dueDate, r.status, r.createdAt],
    );
    return res.rows.length > 0;
  }
  async getReceivable(id: string): Promise<Receivable | null> {
    const r = await this.db.query('SELECT * FROM receivables WHERE id = $1', [id]);
    return r.rows[0] ? asReceivable(r.rows[0]) : null;
  }
  async listOpen(): Promise<Receivable[]> {
    const r = await this.db.query(`SELECT * FROM receivables WHERE status <> 'settled' ORDER BY due_date`);
    return r.rows.map(asReceivable);
  }
  async updateReceivable(id: string, patch: { balanceMinor?: number; status?: ReceivableStatus }): Promise<void> {
    await this.db.query('UPDATE receivables SET balance_minor = COALESCE($2, balance_minor), status = COALESCE($3, status) WHERE id = $1', [id, patch.balanceMinor ?? null, patch.status ?? null]);
  }
  async insertMatch(m: BankMatch): Promise<boolean> {
    const r = await this.db.query(
      'INSERT INTO bank_matches (tx_id, receivable_id, amount_minor, status, received_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING tx_id',
      [m.txId, m.receivableId, m.amountMinor, m.status, m.receivedAt],
    );
    return r.rows.length > 0;
  }
  async getMatch(txId: string): Promise<BankMatch | null> {
    const r = await this.db.query('SELECT * FROM bank_matches WHERE tx_id = $1', [txId]);
    return r.rows[0] ? asMatch(r.rows[0]) : null;
  }
  async matchesFor(receivableId: string): Promise<BankMatch[]> {
    const r = await this.db.query('SELECT * FROM bank_matches WHERE receivable_id = $1', [receivableId]);
    return r.rows.map(asMatch);
  }
  async updateMatch(txId: string, status: BankMatch['status']): Promise<void> {
    await this.db.query('UPDATE bank_matches SET status = $2 WHERE tx_id = $1', [txId, status]);
  }
  async insertDraft(d: DunningDraft): Promise<boolean> {
    const r = await this.db.query(
      'INSERT INTO dunning_drafts (id, receivable_id, step, status, body, created_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING id',
      [d.id, d.receivableId, d.step, d.status, d.body, d.createdAt],
    );
    return r.rows.length > 0;
  }
  async draftsFor(receivableId: string): Promise<DunningDraft[]> {
    const r = await this.db.query('SELECT * FROM dunning_drafts WHERE receivable_id = $1 ORDER BY created_at', [receivableId]);
    return r.rows.map(asDraft);
  }
  async setDraftStatus(id: string, status: DraftStatus): Promise<void> {
    await this.db.query('UPDATE dunning_drafts SET status = $2 WHERE id = $1', [id, status]);
  }
  async insertSettlement(s: Settlement): Promise<boolean> {
    const r = await this.db.query(
      `INSERT INTO settlements (id, receivable_id, status, installments, proposed_by, created_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6) ON CONFLICT DO NOTHING RETURNING id`,
      [s.id, s.receivableId, s.status, JSON.stringify(s.installments), s.proposedBy, s.createdAt],
    );
    return r.rows.length > 0;
  }
  async getSettlement(id: string): Promise<Settlement | null> {
    const r = await this.db.query('SELECT * FROM settlements WHERE id = $1', [id]);
    return r.rows[0] ? asSettlement(r.rows[0]) : null;
  }
  async decideSettlement(id: string, status: Exclude<SettlementStatus, 'proposed'>, by: string, atIso: string): Promise<void> {
    await this.db.query(`UPDATE settlements SET status = $2, decided_by = $3, decided_at = $4 WHERE id = $1 AND status = 'proposed'`, [id, status, by, atIso]);
  }
}
