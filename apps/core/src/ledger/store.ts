import type { Queryable } from '../safety/counter-store.js';
import type { Account, BankLine, CloseRequest, Entry, Line, OpenItem, Period, TrialRow } from './types.js';

/** Magazyn ksiegi. Brak metod edycji/usuwania zaksiegowanego zapisu: korekta wylacznie storno. */
export interface LedgerStore {
  insertAccount(a: Account): Promise<{ account: Account; created: boolean }>;
  getAccount(code: string): Promise<Account | undefined>;
  insertPeriod(period: string): Promise<{ period: Period; created: boolean }>;
  getPeriod(period: string): Promise<Period | undefined>;
  closePeriod(period: string, by: string, nowIso: string): Promise<Period | undefined>;
  /** Idempotentnie po (sourceKind, sourceRef). */
  insertEntry(e: Entry): Promise<{ entry: Entry; created: boolean }>;
  getEntry(id: string): Promise<Entry | undefined>;
  getEntryBySource(kind: Entry['sourceKind'], ref: string): Promise<Entry | undefined>;
  getEntryByReversed(id: string): Promise<Entry | undefined>;
  listEntries(period: string, status?: Entry['status']): Promise<Entry[]>;
  /** Tylko draft -> posted; zaksiegowany zapis jest niezmienny. */
  markPosted(id: string, by: string, nowIso: string): Promise<Entry | undefined>;
  insertOpenItem(i: OpenItem): Promise<{ item: OpenItem; created: boolean }>;
  getOpenItem(id: string): Promise<OpenItem | undefined>;
  listOpenItems(status?: OpenItem['status']): Promise<OpenItem[]>;
  updateOpenItem(id: string, patch: Pick<OpenItem, 'openMinor' | 'status'>): Promise<OpenItem | undefined>;
  insertBankLine(b: BankLine): Promise<{ line: BankLine; created: boolean }>;
  getBankLine(id: string): Promise<BankLine | undefined>;
  listBankLines(status?: BankLine['status']): Promise<BankLine[]>;
  updateBankLine(id: string, patch: Partial<Pick<BankLine, 'status' | 'openItemId' | 'entryId'>>): Promise<BankLine | undefined>;
  insertCloseRequest(r: CloseRequest): Promise<{ request: CloseRequest; created: boolean }>;
  getCloseRequest(period: string): Promise<CloseRequest | undefined>;
  decideCloseRequest(period: string, status: 'approved' | 'rejected', by: string, nowIso: string): Promise<CloseRequest | undefined>;
  trialBalance(period: string): Promise<TrialRow[]>;
}

export class InMemoryLedgerStore implements LedgerStore {
  readonly accounts = new Map<string, Account>();
  readonly periods = new Map<string, Period>();
  readonly entries = new Map<string, Entry>();
  readonly openItems = new Map<string, OpenItem>();
  readonly bankLines = new Map<string, BankLine>();
  readonly closeRequests = new Map<string, CloseRequest>();

  async insertAccount(a: Account) {
    const ex = this.accounts.get(a.code);
    if (ex) return { account: ex, created: false };
    this.accounts.set(a.code, a);
    return { account: a, created: true };
  }
  async getAccount(code: string) {
    return this.accounts.get(code);
  }
  async insertPeriod(period: string) {
    const ex = this.periods.get(period);
    if (ex) return { period: ex, created: false };
    const p: Period = { period, status: 'open', closedBy: null, closedAt: null };
    this.periods.set(period, p);
    return { period: p, created: true };
  }
  async getPeriod(period: string) {
    return this.periods.get(period);
  }
  async closePeriod(period: string, by: string, nowIso: string) {
    const p = this.periods.get(period);
    if (!p) return undefined;
    const next: Period = { ...p, status: 'closed', closedBy: p.closedBy ?? by, closedAt: p.closedAt ?? nowIso };
    this.periods.set(period, next);
    return next;
  }
  async insertEntry(e: Entry) {
    const dup = [...this.entries.values()].find((x) => x.sourceKind === e.sourceKind && x.sourceRef === e.sourceRef);
    if (dup) return { entry: dup, created: false };
    this.entries.set(e.id, e);
    return { entry: e, created: true };
  }
  async getEntry(id: string) {
    return this.entries.get(id);
  }
  async getEntryBySource(kind: Entry['sourceKind'], ref: string) {
    return [...this.entries.values()].find((x) => x.sourceKind === kind && x.sourceRef === ref);
  }
  async getEntryByReversed(id: string) {
    return [...this.entries.values()].find((x) => x.reversesEntryId === id);
  }
  async listEntries(period: string, status?: Entry['status']) {
    return [...this.entries.values()].filter((e) => e.period === period && (!status || e.status === status));
  }
  async markPosted(id: string, by: string, nowIso: string) {
    const e = this.entries.get(id);
    if (!e || e.status !== 'draft') return undefined;
    const next: Entry = { ...e, status: 'posted', postedBy: by, postedAt: nowIso };
    this.entries.set(id, next);
    return next;
  }
  async insertOpenItem(i: OpenItem) {
    const dup = [...this.openItems.values()].find((x) => x.kind === i.kind && x.docRef === i.docRef);
    if (dup) return { item: dup, created: false };
    this.openItems.set(i.id, i);
    return { item: i, created: true };
  }
  async getOpenItem(id: string) {
    return this.openItems.get(id);
  }
  async listOpenItems(status?: OpenItem['status']) {
    return [...this.openItems.values()].filter((i) => !status || i.status === status);
  }
  async updateOpenItem(id: string, patch: Pick<OpenItem, 'openMinor' | 'status'>) {
    const cur = this.openItems.get(id);
    if (!cur) return undefined;
    const next = { ...cur, ...patch };
    this.openItems.set(id, next);
    return next;
  }
  async insertBankLine(b: BankLine) {
    const dup = [...this.bankLines.values()].find((x) => x.statementRef === b.statementRef && x.lineRef === b.lineRef);
    if (dup) return { line: dup, created: false };
    this.bankLines.set(b.id, b);
    return { line: b, created: true };
  }
  async getBankLine(id: string) {
    return this.bankLines.get(id);
  }
  async listBankLines(status?: BankLine['status']) {
    return [...this.bankLines.values()].filter((b) => !status || b.status === status);
  }
  async updateBankLine(id: string, patch: Partial<Pick<BankLine, 'status' | 'openItemId' | 'entryId'>>) {
    const cur = this.bankLines.get(id);
    if (!cur) return undefined;
    const next = { ...cur, ...patch };
    this.bankLines.set(id, next);
    return next;
  }
  async insertCloseRequest(r: CloseRequest) {
    const ex = this.closeRequests.get(r.period);
    if (ex) return { request: ex, created: false };
    this.closeRequests.set(r.period, r);
    return { request: r, created: true };
  }
  async getCloseRequest(period: string) {
    return this.closeRequests.get(period);
  }
  async decideCloseRequest(period: string, status: 'approved' | 'rejected', by: string, nowIso: string) {
    const r = this.closeRequests.get(period);
    if (!r || r.status !== 'pending') return undefined;
    const next: CloseRequest = { ...r, status, decidedBy: by, decidedAt: nowIso };
    this.closeRequests.set(period, next);
    return next;
  }
  async trialBalance(period: string) {
    const acc = new Map<string, TrialRow>();
    for (const e of this.entries.values()) {
      if (e.period !== period || e.status !== 'posted') continue;
      for (const l of e.lines) {
        const row = acc.get(l.accountCode) ?? { accountCode: l.accountCode, debitMinor: 0, creditMinor: 0 };
        if (l.side === 'debit') row.debitMinor += l.amountMinor;
        else row.creditMinor += l.amountMinor;
        acc.set(l.accountCode, row);
      }
    }
    return [...acc.values()].sort((a, b) => a.accountCode.localeCompare(b.accountCode));
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));
const dateOnly = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const num = (v: unknown): number => Number(v);
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

const toAccount = (r: Record<string, unknown>): Account => ({ code: String(r['code']), name: String(r['name']), kind: String(r['kind']) as Account['kind'], active: r['active'] === true, createdAt: iso(r['created_at']) });
const toPeriod = (r: Record<string, unknown>): Period => ({ period: String(r['period']), status: String(r['status']) as Period['status'], closedBy: strOrNull(r['closed_by']), closedAt: isoOrNull(r['closed_at']) });
const toEntry = (r: Record<string, unknown>, lines: Line[]): Entry => ({
  id: String(r['id']),
  period: String(r['period']),
  bookedOn: dateOnly(r['booked_on']),
  description: String(r['description']),
  sourceKind: String(r['source_kind']) as Entry['sourceKind'],
  sourceRef: String(r['source_ref']),
  status: String(r['status']) as Entry['status'],
  reversesEntryId: strOrNull(r['reverses_entry_id']),
  openItemId: strOrNull(r['open_item_id']),
  openItemEffect: strOrNull(r['open_item_effect']) as Entry['openItemEffect'],
  settleMinor: numOrNull(r['settle_minor']),
  createdBy: String(r['created_by']),
  createdByKind: String(r['created_by_kind']) as Entry['createdByKind'],
  createdAt: iso(r['created_at']),
  postedBy: strOrNull(r['posted_by']),
  postedAt: isoOrNull(r['posted_at']),
  lines,
});
const toLine = (r: Record<string, unknown>): Line => ({ lineNo: num(r['line_no']), accountCode: String(r['account_code']), side: String(r['side']) as Line['side'], amountMinor: num(r['amount_minor']) });
const toOpenItem = (r: Record<string, unknown>): OpenItem => ({
  id: String(r['id']),
  partnerRef: String(r['partner_ref']),
  kind: String(r['kind']) as OpenItem['kind'],
  docRef: String(r['doc_ref']),
  amountMinor: num(r['amount_minor']),
  openMinor: num(r['open_minor']),
  dueDate: dateOnly(r['due_date']),
  status: String(r['status']) as OpenItem['status'],
  entryId: strOrNull(r['entry_id']),
  createdAt: iso(r['created_at']),
});
const toBankLine = (r: Record<string, unknown>): BankLine => ({
  id: String(r['id']),
  statementRef: String(r['statement_ref']),
  lineRef: String(r['line_ref']),
  bookedOn: dateOnly(r['booked_on']),
  amountMinor: num(r['amount_minor']),
  reference: String(r['reference']),
  status: String(r['status']) as BankLine['status'],
  openItemId: strOrNull(r['open_item_id']),
  entryId: strOrNull(r['entry_id']),
  importedAt: iso(r['imported_at']),
});
const toClose = (r: Record<string, unknown>): CloseRequest => ({
  period: String(r['period']),
  status: String(r['status']) as CloseRequest['status'],
  requestedBy: String(r['requested_by']),
  intentId: String(r['intent_id']),
  requestedAt: iso(r['requested_at']),
  decidedBy: strOrNull(r['decided_by']),
  decidedAt: isoOrNull(r['decided_at']),
});

/** Postgres. Spojnosc (bilans, okres otwarty, niezmiennosc) pilnuja dodatkowo triggery z migracji 0220-0223. */
export class PgLedgerStore implements LedgerStore {
  constructor(private readonly db: Queryable) {}

  private async one(sql: string, params: unknown[]): Promise<Record<string, unknown> | undefined> {
    return (await this.db.query(sql, params)).rows[0];
  }

  async insertAccount(a: Account) {
    const ins = await this.one('INSERT INTO ledger_accounts (code, name, kind, active, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING *', [a.code, a.name, a.kind, a.active, a.createdAt]);
    if (ins) return { account: toAccount(ins), created: true };
    return { account: (await this.getAccount(a.code)) ?? a, created: false };
  }
  async getAccount(code: string) {
    const r = await this.one('SELECT * FROM ledger_accounts WHERE code = $1', [code]);
    return r ? toAccount(r) : undefined;
  }
  async insertPeriod(period: string) {
    const ins = await this.one("INSERT INTO ledger_periods (period, status) VALUES ($1, 'open') ON CONFLICT DO NOTHING RETURNING *", [period]);
    if (ins) return { period: toPeriod(ins), created: true };
    return { period: (await this.getPeriod(period)) ?? { period, status: 'open' as const, closedBy: null, closedAt: null }, created: false };
  }
  async getPeriod(period: string) {
    const r = await this.one('SELECT * FROM ledger_periods WHERE period = $1', [period]);
    return r ? toPeriod(r) : undefined;
  }
  async closePeriod(period: string, by: string, nowIso: string) {
    const r = await this.one("UPDATE ledger_periods SET status = 'closed', closed_by = COALESCE(closed_by, $2), closed_at = COALESCE(closed_at, $3) WHERE period = $1 RETURNING *", [period, by, nowIso]);
    return r ? toPeriod(r) : undefined;
  }
  async insertEntry(e: Entry) {
    const ins = await this.one(
      `INSERT INTO ledger_entries (id, period, booked_on, description, source_kind, source_ref, status, reverses_entry_id, open_item_id, open_item_effect, settle_minor, created_by, created_by_kind, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'draft', $7, $8, $9, $10, $11, $12, $13) ON CONFLICT DO NOTHING RETURNING id`,
      [e.id, e.period, e.bookedOn, e.description, e.sourceKind, e.sourceRef, e.reversesEntryId, e.openItemId, e.openItemEffect, e.settleMinor, e.createdBy, e.createdByKind, e.createdAt],
    );
    if (!ins) {
      const ex = await this.one('SELECT id FROM ledger_entries WHERE source_kind = $1 AND source_ref = $2', [e.sourceKind, e.sourceRef]);
      // Konflikt inny niz idempotencja zrodla (np. drugi storno tego samego zapisu) to blad, nie ciche created:false.
      if (!ex) throw new Error('Konflikt unikalnosci zapisu ksiegowego (np. storno juz istnieje)');
      const found = await this.getEntry(String(ex['id']));
      return { entry: found ?? e, created: false };
    }
    for (const l of e.lines) {
      await this.db.query('INSERT INTO ledger_lines (entry_id, line_no, account_code, side, amount_minor) VALUES ($1, $2, $3, $4, $5)', [e.id, l.lineNo, l.accountCode, l.side, l.amountMinor]);
    }
    return { entry: e, created: true };
  }
  async getEntry(id: string) {
    const r = await this.one('SELECT * FROM ledger_entries WHERE id = $1', [id]);
    if (!r) return undefined;
    const lines = (await this.db.query('SELECT * FROM ledger_lines WHERE entry_id = $1 ORDER BY line_no', [id])).rows.map(toLine);
    return toEntry(r, lines);
  }
  async getEntryBySource(kind: Entry['sourceKind'], ref: string) {
    const r = await this.one('SELECT id FROM ledger_entries WHERE source_kind = $1 AND source_ref = $2', [kind, ref]);
    return r ? this.getEntry(String(r['id'])) : undefined;
  }
  async getEntryByReversed(id: string) {
    const r = await this.one('SELECT id FROM ledger_entries WHERE reverses_entry_id = $1', [id]);
    return r ? this.getEntry(String(r['id'])) : undefined;
  }
  async listEntries(period: string, status?: Entry['status']) {
    const rows = (await this.db.query('SELECT id FROM ledger_entries WHERE period = $1 AND ($2::text IS NULL OR status = $2) ORDER BY created_at, id', [period, status ?? null])).rows;
    const out: Entry[] = [];
    for (const r of rows) {
      const e = await this.getEntry(String(r['id']));
      if (e) out.push(e);
    }
    return out;
  }
  async markPosted(id: string, by: string, nowIso: string) {
    const r = await this.one("UPDATE ledger_entries SET status = 'posted', posted_by = $2, posted_at = $3 WHERE id = $1 AND status = 'draft' RETURNING id", [id, by, nowIso]);
    return r ? this.getEntry(id) : undefined;
  }
  async insertOpenItem(i: OpenItem) {
    const ins = await this.one(
      `INSERT INTO ledger_open_items (id, partner_ref, kind, doc_ref, amount_minor, open_minor, due_date, status, entry_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT DO NOTHING RETURNING *`,
      [i.id, i.partnerRef, i.kind, i.docRef, i.amountMinor, i.openMinor, i.dueDate, i.status, i.entryId, i.createdAt],
    );
    if (ins) return { item: toOpenItem(ins), created: true };
    const ex = await this.one('SELECT * FROM ledger_open_items WHERE kind = $1 AND doc_ref = $2', [i.kind, i.docRef]);
    return { item: ex ? toOpenItem(ex) : i, created: false };
  }
  async getOpenItem(id: string) {
    const r = await this.one('SELECT * FROM ledger_open_items WHERE id = $1', [id]);
    return r ? toOpenItem(r) : undefined;
  }
  async listOpenItems(status?: OpenItem['status']) {
    return (await this.db.query('SELECT * FROM ledger_open_items WHERE ($1::text IS NULL OR status = $1) ORDER BY due_date, id', [status ?? null])).rows.map(toOpenItem);
  }
  async updateOpenItem(id: string, patch: Pick<OpenItem, 'openMinor' | 'status'>) {
    const r = await this.one('UPDATE ledger_open_items SET open_minor = $2, status = $3 WHERE id = $1 RETURNING *', [id, patch.openMinor, patch.status]);
    return r ? toOpenItem(r) : undefined;
  }
  async insertBankLine(b: BankLine) {
    const ins = await this.one(
      `INSERT INTO ledger_bank_lines (id, statement_ref, line_ref, booked_on, amount_minor, reference, status, imported_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'imported', $7) ON CONFLICT DO NOTHING RETURNING *`,
      [b.id, b.statementRef, b.lineRef, b.bookedOn, b.amountMinor, b.reference, b.importedAt],
    );
    if (ins) return { line: toBankLine(ins), created: true };
    const ex = await this.one('SELECT * FROM ledger_bank_lines WHERE statement_ref = $1 AND line_ref = $2', [b.statementRef, b.lineRef]);
    return { line: ex ? toBankLine(ex) : b, created: false };
  }
  async getBankLine(id: string) {
    const r = await this.one('SELECT * FROM ledger_bank_lines WHERE id = $1', [id]);
    return r ? toBankLine(r) : undefined;
  }
  async listBankLines(status?: BankLine['status']) {
    return (await this.db.query('SELECT * FROM ledger_bank_lines WHERE ($1::text IS NULL OR status = $1) ORDER BY booked_on, id', [status ?? null])).rows.map(toBankLine);
  }
  async updateBankLine(id: string, patch: Partial<Pick<BankLine, 'status' | 'openItemId' | 'entryId'>>) {
    const cur = await this.getBankLine(id);
    if (!cur) return undefined;
    const n = { ...cur, ...patch };
    const r = await this.one('UPDATE ledger_bank_lines SET status = $2, open_item_id = $3, entry_id = $4 WHERE id = $1 RETURNING *', [id, n.status, n.openItemId, n.entryId]);
    return r ? toBankLine(r) : undefined;
  }
  async insertCloseRequest(r: CloseRequest) {
    const ins = await this.one(
      `INSERT INTO ledger_close_requests (period, status, requested_by, intent_id, requested_at) VALUES ($1, 'pending', $2, $3, $4) ON CONFLICT DO NOTHING RETURNING *`,
      [r.period, r.requestedBy, r.intentId, r.requestedAt],
    );
    if (ins) return { request: toClose(ins), created: true };
    return { request: (await this.getCloseRequest(r.period)) ?? r, created: false };
  }
  async getCloseRequest(period: string) {
    const r = await this.one('SELECT * FROM ledger_close_requests WHERE period = $1', [period]);
    return r ? toClose(r) : undefined;
  }
  async decideCloseRequest(period: string, status: 'approved' | 'rejected', by: string, nowIso: string) {
    const r = await this.one("UPDATE ledger_close_requests SET status = $2, decided_by = $3, decided_at = $4 WHERE period = $1 AND status = 'pending' RETURNING *", [period, status, by, nowIso]);
    return r ? toClose(r) : undefined;
  }
  async trialBalance(period: string) {
    const rows = (
      await this.db.query(
        `SELECT l.account_code,
                COALESCE(SUM(l.amount_minor) FILTER (WHERE l.side = 'debit'), 0) AS debit_minor,
                COALESCE(SUM(l.amount_minor) FILTER (WHERE l.side = 'credit'), 0) AS credit_minor
         FROM ledger_lines l JOIN ledger_entries e ON e.id = l.entry_id
         WHERE e.period = $1 AND e.status = 'posted' GROUP BY l.account_code ORDER BY l.account_code`,
        [period],
      )
    ).rows;
    return rows.map((r) => ({ accountCode: String(r['account_code']), debitMinor: num(r['debit_minor']), creditMinor: num(r['credit_minor']) }));
  }
}
