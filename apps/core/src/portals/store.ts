import type { Queryable } from '../safety/counter-store.js';
import type { AccountStatus, DraftStatus, PortalAccessEntry, PortalAccount, PortalDraft, PortalKind } from './types.js';

export interface PortalsStore {
  /** Idempotentnie po `ref`; konflikt (rodzaj, podmiot) pod innym kodem zwraca istniejace konto z created=false. */
  insertAccount(a: PortalAccount): Promise<{ account: PortalAccount; created: boolean }>;
  getAccount(id: string): Promise<PortalAccount | undefined>;
  updateAccountStatus(id: string, from: AccountStatus, to: AccountStatus): Promise<PortalAccount | undefined>;
  /** Idempotentnie po `ref`. */
  insertDraft(d: PortalDraft): Promise<{ draft: PortalDraft; created: boolean }>;
  getDraft(id: string): Promise<PortalDraft | undefined>;
  /** Zmiana tylko z oczekiwanego statusu `from` (kontrola wyscigu). */
  updateDraft(id: string, from: DraftStatus, patch: { status: DraftStatus; reviewedBy?: string }): Promise<PortalDraft | undefined>;
  listDrafts(accountId: string): Promise<PortalDraft[]>;
  appendAccess(e: PortalAccessEntry): Promise<void>;
  listAccess(accountId: string): Promise<PortalAccessEntry[]>;
}

export class InMemoryPortalsStore implements PortalsStore {
  readonly accounts = new Map<string, PortalAccount>();
  readonly drafts = new Map<string, PortalDraft>();
  readonly access: PortalAccessEntry[] = [];

  async insertAccount(a: PortalAccount): Promise<{ account: PortalAccount; created: boolean }> {
    const dup = [...this.accounts.values()].find((x) => x.ref === a.ref || (x.kind === a.kind && x.subjectRef === a.subjectRef));
    if (dup) return { account: dup, created: false };
    this.accounts.set(a.id, a);
    return { account: a, created: true };
  }
  async getAccount(id: string): Promise<PortalAccount | undefined> {
    return this.accounts.get(id);
  }
  async updateAccountStatus(id: string, from: AccountStatus, to: AccountStatus): Promise<PortalAccount | undefined> {
    const cur = this.accounts.get(id);
    if (!cur || cur.status !== from) return undefined;
    const next = { ...cur, status: to };
    this.accounts.set(id, next);
    return next;
  }
  async insertDraft(d: PortalDraft): Promise<{ draft: PortalDraft; created: boolean }> {
    const dup = [...this.drafts.values()].find((x) => x.ref === d.ref);
    if (dup) return { draft: dup, created: false };
    this.drafts.set(d.id, d);
    return { draft: d, created: true };
  }
  async getDraft(id: string): Promise<PortalDraft | undefined> {
    return this.drafts.get(id);
  }
  async updateDraft(id: string, from: DraftStatus, patch: { status: DraftStatus; reviewedBy?: string }): Promise<PortalDraft | undefined> {
    const cur = this.drafts.get(id);
    if (!cur || cur.status !== from) return undefined;
    const next = { ...cur, status: patch.status, reviewedBy: patch.reviewedBy ?? cur.reviewedBy };
    this.drafts.set(id, next);
    return next;
  }
  async listDrafts(accountId: string): Promise<PortalDraft[]> {
    return [...this.drafts.values()].filter((d) => d.accountId === accountId).sort((a, b) => a.ref.localeCompare(b.ref));
  }
  async appendAccess(e: PortalAccessEntry): Promise<void> {
    this.access.push(e);
  }
  async listAccess(accountId: string): Promise<PortalAccessEntry[]> {
    return this.access.filter((e) => e.accountId === accountId);
  }
}

type Row = Record<string, unknown>;
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const toAccount = (r: Row): PortalAccount => ({ id: String(r['id']), ref: String(r['ref']), kind: String(r['kind']) as PortalKind, subjectRef: String(r['subject_ref']), status: String(r['status']) as AccountStatus, createdAt: iso(r['created_at']) });
const toDraft = (r: Row): PortalDraft => ({
  id: String(r['id']),
  ref: String(r['ref']),
  accountId: String(r['account_id']),
  draftKind: String(r['draft_kind']) as PortalDraft['draftKind'],
  topicCode: String(r['topic_code']),
  noteRef: strOrNull(r['note_ref']),
  status: String(r['status']) as DraftStatus,
  reviewedBy: strOrNull(r['reviewed_by']),
  createdAt: iso(r['created_at']),
});

export class PgPortalsStore implements PortalsStore {
  constructor(private readonly db: Queryable) {}

  async insertAccount(a: PortalAccount): Promise<{ account: PortalAccount; created: boolean }> {
    const ins = await this.db.query('INSERT INTO portal_accounts (id, ref, kind, subject_ref, status, created_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING *', [a.id, a.ref, a.kind, a.subjectRef, a.status, a.createdAt]);
    if (ins.rows[0]) return { account: toAccount(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM portal_accounts WHERE ref = $1 OR (kind = $2 AND subject_ref = $3) LIMIT 1', [a.ref, a.kind, a.subjectRef]);
    return { account: toAccount(ex.rows[0] ?? {}), created: false };
  }
  async getAccount(id: string): Promise<PortalAccount | undefined> {
    const r = (await this.db.query('SELECT * FROM portal_accounts WHERE id = $1', [id])).rows[0];
    return r ? toAccount(r) : undefined;
  }
  async updateAccountStatus(id: string, from: AccountStatus, to: AccountStatus): Promise<PortalAccount | undefined> {
    const r = (await this.db.query('UPDATE portal_accounts SET status = $3 WHERE id = $1 AND status = $2 RETURNING *', [id, from, to])).rows[0];
    return r ? toAccount(r) : undefined;
  }
  async insertDraft(d: PortalDraft): Promise<{ draft: PortalDraft; created: boolean }> {
    const ins = await this.db.query('INSERT INTO portal_drafts (id, ref, account_id, draft_kind, topic_code, note_ref, status, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (ref) DO NOTHING RETURNING *', [d.id, d.ref, d.accountId, d.draftKind, d.topicCode, d.noteRef, d.status, d.createdAt]);
    if (ins.rows[0]) return { draft: toDraft(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM portal_drafts WHERE ref = $1', [d.ref]);
    return { draft: toDraft(ex.rows[0] ?? {}), created: false };
  }
  async getDraft(id: string): Promise<PortalDraft | undefined> {
    const r = (await this.db.query('SELECT * FROM portal_drafts WHERE id = $1', [id])).rows[0];
    return r ? toDraft(r) : undefined;
  }
  async updateDraft(id: string, from: DraftStatus, patch: { status: DraftStatus; reviewedBy?: string }): Promise<PortalDraft | undefined> {
    const r = (await this.db.query('UPDATE portal_drafts SET status = $3, reviewed_by = COALESCE($4, reviewed_by) WHERE id = $1 AND status = $2 RETURNING *', [id, from, patch.status, patch.reviewedBy ?? null])).rows[0];
    return r ? toDraft(r) : undefined;
  }
  async listDrafts(accountId: string): Promise<PortalDraft[]> {
    return (await this.db.query('SELECT * FROM portal_drafts WHERE account_id = $1 ORDER BY ref', [accountId])).rows.map(toDraft);
  }
  async appendAccess(e: PortalAccessEntry): Promise<void> {
    await this.db.query('INSERT INTO portal_access_log (id, account_id, view_kind, actor_id, created_at) VALUES ($1, $2, $3, $4, $5)', [e.id, e.accountId, e.viewKind, e.actorId, e.createdAt]);
  }
  async listAccess(accountId: string): Promise<PortalAccessEntry[]> {
    return (await this.db.query('SELECT * FROM portal_access_log WHERE account_id = $1 ORDER BY created_at', [accountId])).rows.map((r) => ({ id: String(r['id']), accountId: String(r['account_id']), viewKind: String(r['view_kind']) as PortalAccessEntry['viewKind'], actorId: String(r['actor_id']), createdAt: iso(r['created_at']) }));
  }
}
