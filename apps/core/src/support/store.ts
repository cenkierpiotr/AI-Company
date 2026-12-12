import { randomUUID } from 'node:crypto';
import type { Queryable } from '../safety/counter-store.js';
import type { DecisionStatus, ExceptionKind, NewTicket, ReplyDraft, SupportException, Ticket, TicketPatch, TicketStatus } from './types.js';

export interface SupportStore {
  /** Idempotentnie po externalId: drugi raz zwraca istniejace zgloszenie (created=false). */
  insertIfAbsent(t: NewTicket): Promise<{ ticket: Ticket; created: boolean }>;
  get(id: string): Promise<Ticket | null>;
  sealedContent(id: string): Promise<{ subject: Buffer; body: Buffer } | null>;
  update(id: string, patch: TicketPatch): Promise<Ticket | null>;
  list(status: TicketStatus | undefined, limit: number): Promise<Ticket[]>;
  /** Zgloszenia `open` z terminem SLA <= `nowIso`. */
  overdue(nowIso: string, limit: number): Promise<Ticket[]>;
  insertException(e: { ticketId: string; kind: ExceptionKind; proposedBy: string; createdAt: string }): Promise<SupportException>;
  pendingException(ticketId: string, kind: ExceptionKind): Promise<SupportException | null>;
  getException(id: string): Promise<SupportException | null>;
  /** Tylko z pending; null gdy brak lub juz rozstrzygniete. */
  decideException(id: string, status: 'approved' | 'rejected', by: string, at: string): Promise<SupportException | null>;
  insertReplyDraft(d: { ticketId: string; content: Buffer; createdAt: string }): Promise<ReplyDraft>;
  decideReplyDraft(id: string, status: 'approved' | 'rejected'): Promise<ReplyDraft | null>;
}

const toDecision = (s: unknown): DecisionStatus => s as DecisionStatus;

export class InMemorySupportStore implements SupportStore {
  readonly tickets = new Map<string, Ticket>();
  readonly content = new Map<string, { subject: Buffer; body: Buffer }>();
  readonly exceptions = new Map<string, SupportException>();
  readonly replies = new Map<string, ReplyDraft & { content: Buffer }>();
  private readonly byExternal = new Map<string, string>();

  async insertIfAbsent(t: NewTicket): Promise<{ ticket: Ticket; created: boolean }> {
    const existing = this.byExternal.get(t.externalId);
    if (existing !== undefined) return { ticket: this.tickets.get(existing) as Ticket, created: false };
    const id = randomUUID();
    const ticket: Ticket = {
      id,
      externalId: t.externalId,
      channel: t.channel,
      fromHash: t.fromHash,
      orderRef: t.orderRef,
      category: 'other',
      priority: t.priority,
      status: 'open',
      slaDueAt: t.slaDueAt,
      escalatedReason: null,
      complaintRef: null,
      correctionDraftRef: null,
      createdAt: t.createdAt,
      updatedAt: t.createdAt,
      resolvedBy: null,
      resolvedAt: null,
    };
    this.tickets.set(id, ticket);
    this.content.set(id, { subject: t.subject, body: t.body });
    this.byExternal.set(t.externalId, id);
    return { ticket, created: true };
  }
  async get(id: string): Promise<Ticket | null> {
    return this.tickets.get(id) ?? null;
  }
  async sealedContent(id: string): Promise<{ subject: Buffer; body: Buffer } | null> {
    return this.content.get(id) ?? null;
  }
  async update(id: string, patch: TicketPatch): Promise<Ticket | null> {
    const cur = this.tickets.get(id);
    if (!cur) return null;
    const next: Ticket = { ...cur };
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) (next as unknown as Record<string, unknown>)[k] = v;
    this.tickets.set(id, next);
    return next;
  }
  async list(status: TicketStatus | undefined, limit: number): Promise<Ticket[]> {
    return [...this.tickets.values()]
      .filter((t) => status === undefined || t.status === status)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, limit);
  }
  async overdue(nowIso: string, limit: number): Promise<Ticket[]> {
    return [...this.tickets.values()].filter((t) => t.status === 'open' && Date.parse(t.slaDueAt) <= Date.parse(nowIso)).slice(0, limit);
  }
  async insertException(e: { ticketId: string; kind: ExceptionKind; proposedBy: string; createdAt: string }): Promise<SupportException> {
    const rec: SupportException = { id: randomUUID(), ticketId: e.ticketId, kind: e.kind, status: 'pending', proposedBy: e.proposedBy, decidedBy: null, decidedAt: null, createdAt: e.createdAt };
    this.exceptions.set(rec.id, rec);
    return rec;
  }
  async pendingException(ticketId: string, kind: ExceptionKind): Promise<SupportException | null> {
    return [...this.exceptions.values()].find((x) => x.ticketId === ticketId && x.kind === kind && x.status === 'pending') ?? null;
  }
  async getException(id: string): Promise<SupportException | null> {
    return this.exceptions.get(id) ?? null;
  }
  async decideException(id: string, status: 'approved' | 'rejected', by: string, at: string): Promise<SupportException | null> {
    const cur = this.exceptions.get(id);
    if (!cur || cur.status !== 'pending') return null;
    const next: SupportException = { ...cur, status, decidedBy: by, decidedAt: at };
    this.exceptions.set(id, next);
    return next;
  }
  async insertReplyDraft(d: { ticketId: string; content: Buffer; createdAt: string }): Promise<ReplyDraft> {
    const rec = { id: randomUUID(), ticketId: d.ticketId, status: 'draft' as const, createdAt: d.createdAt, content: d.content };
    this.replies.set(rec.id, rec);
    return { id: rec.id, ticketId: rec.ticketId, status: rec.status, createdAt: rec.createdAt };
  }
  async decideReplyDraft(id: string, status: 'approved' | 'rejected'): Promise<ReplyDraft | null> {
    const cur = this.replies.get(id);
    if (!cur || cur.status !== 'draft') return null;
    const next = { ...cur, status };
    this.replies.set(id, next);
    return { id: next.id, ticketId: next.ticketId, status: next.status, createdAt: next.createdAt };
  }
}

const iso = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v));
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

const asTicket = (r: Record<string, unknown>): Ticket => ({
  id: String(r['id']),
  externalId: String(r['external_id']),
  channel: r['channel'] as Ticket['channel'],
  fromHash: String(r['from_hash']),
  orderRef: str(r['order_ref']),
  category: r['category'] as Ticket['category'],
  priority: r['priority'] as Ticket['priority'],
  status: r['status'] as Ticket['status'],
  slaDueAt: iso(r['sla_due_at']) as string,
  escalatedReason: str(r['escalated_reason']),
  complaintRef: str(r['complaint_ref']),
  correctionDraftRef: str(r['correction_draft_ref']),
  createdAt: iso(r['created_at']) as string,
  updatedAt: iso(r['updated_at']) as string,
  resolvedBy: str(r['resolved_by']),
  resolvedAt: iso(r['resolved_at']),
});

const asException = (r: Record<string, unknown>): SupportException => ({
  id: String(r['id']),
  ticketId: String(r['ticket_id']),
  kind: r['kind'] as ExceptionKind,
  status: toDecision(r['status']),
  proposedBy: String(r['proposed_by']),
  decidedBy: str(r['decided_by']),
  decidedAt: iso(r['decided_at']),
  createdAt: iso(r['created_at']) as string,
});

const asReply = (r: Record<string, unknown>): ReplyDraft => ({ id: String(r['id']), ticketId: String(r['ticket_id']), status: r['status'] as ReplyDraft['status'], createdAt: iso(r['created_at']) as string });

// Kolumny patcha mapowane na stale nazwy kolumn (bez interpolacji danych w SQL).
const PATCH_COLUMNS: ReadonlyArray<[keyof TicketPatch, string]> = [
  ['category', 'category'],
  ['priority', 'priority'],
  ['status', 'status'],
  ['slaDueAt', 'sla_due_at'],
  ['escalatedReason', 'escalated_reason'],
  ['complaintRef', 'complaint_ref'],
  ['correctionDraftRef', 'correction_draft_ref'],
  ['resolvedBy', 'resolved_by'],
  ['resolvedAt', 'resolved_at'],
  ['updatedAt', 'updated_at'],
];

/** Implementacja Pg (migracje 0172 i 0173); testowana na atrapie Queryable, int na serwerze testowym. */
export class PgSupportStore implements SupportStore {
  constructor(private readonly db: Queryable) {}

  async insertIfAbsent(t: NewTicket): Promise<{ ticket: Ticket; created: boolean }> {
    const ins = await this.db.query(
      `INSERT INTO support_tickets (external_id, channel, from_hash, subject, body, order_ref, priority, sla_due_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
       ON CONFLICT (external_id) DO NOTHING
       RETURNING *`,
      [t.externalId, t.channel, t.fromHash, t.subject, t.body, t.orderRef, t.priority, t.slaDueAt, t.createdAt],
    );
    if (ins.rows[0]) return { ticket: asTicket(ins.rows[0]), created: true };
    const cur = await this.db.query('SELECT * FROM support_tickets WHERE external_id = $1', [t.externalId]);
    if (!cur.rows[0]) throw new Error('zgloszenie zniklo po konflikcie external_id');
    return { ticket: asTicket(cur.rows[0]), created: false };
  }

  async get(id: string): Promise<Ticket | null> {
    const r = await this.db.query('SELECT * FROM support_tickets WHERE id = $1', [id]);
    return r.rows[0] ? asTicket(r.rows[0]) : null;
  }

  async sealedContent(id: string): Promise<{ subject: Buffer; body: Buffer } | null> {
    const r = await this.db.query('SELECT subject, body FROM support_tickets WHERE id = $1', [id]);
    const row = r.rows[0];
    return row ? { subject: row['subject'] as Buffer, body: row['body'] as Buffer } : null;
  }

  async update(id: string, patch: TicketPatch): Promise<Ticket | null> {
    const sets: string[] = [];
    const params: unknown[] = [id];
    for (const [key, col] of PATCH_COLUMNS) {
      const v = patch[key];
      if (v === undefined) continue;
      params.push(v);
      sets.push(`${col} = $${params.length}`);
    }
    const r = await this.db.query(`UPDATE support_tickets SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, params);
    return r.rows[0] ? asTicket(r.rows[0]) : null;
  }

  async list(status: TicketStatus | undefined, limit: number): Promise<Ticket[]> {
    const r = await this.db.query('SELECT * FROM support_tickets WHERE ($1::text IS NULL OR status = $1) ORDER BY created_at DESC LIMIT $2', [status ?? null, limit]);
    return r.rows.map(asTicket);
  }

  async overdue(nowIso: string, limit: number): Promise<Ticket[]> {
    const r = await this.db.query(`SELECT * FROM support_tickets WHERE status = 'open' AND sla_due_at <= $1 ORDER BY sla_due_at LIMIT $2`, [nowIso, limit]);
    return r.rows.map(asTicket);
  }

  async insertException(e: { ticketId: string; kind: ExceptionKind; proposedBy: string; createdAt: string }): Promise<SupportException> {
    const r = await this.db.query('INSERT INTO support_exceptions (ticket_id, kind, proposed_by, created_at) VALUES ($1, $2, $3, $4) RETURNING *', [e.ticketId, e.kind, e.proposedBy, e.createdAt]);
    return asException(r.rows[0] as Record<string, unknown>);
  }

  async pendingException(ticketId: string, kind: ExceptionKind): Promise<SupportException | null> {
    const r = await this.db.query(`SELECT * FROM support_exceptions WHERE ticket_id = $1 AND kind = $2 AND status = 'pending' LIMIT 1`, [ticketId, kind]);
    return r.rows[0] ? asException(r.rows[0]) : null;
  }

  async getException(id: string): Promise<SupportException | null> {
    const r = await this.db.query('SELECT * FROM support_exceptions WHERE id = $1', [id]);
    return r.rows[0] ? asException(r.rows[0]) : null;
  }

  async decideException(id: string, status: 'approved' | 'rejected', by: string, at: string): Promise<SupportException | null> {
    const r = await this.db.query(`UPDATE support_exceptions SET status = $2, decided_by = $3, decided_at = $4 WHERE id = $1 AND status = 'pending' RETURNING *`, [id, status, by, at]);
    return r.rows[0] ? asException(r.rows[0]) : null;
  }

  async insertReplyDraft(d: { ticketId: string; content: Buffer; createdAt: string }): Promise<ReplyDraft> {
    const r = await this.db.query('INSERT INTO support_reply_drafts (ticket_id, content, created_at) VALUES ($1, $2, $3) RETURNING *', [d.ticketId, d.content, d.createdAt]);
    return asReply(r.rows[0] as Record<string, unknown>);
  }

  async decideReplyDraft(id: string, status: 'approved' | 'rejected'): Promise<ReplyDraft | null> {
    const r = await this.db.query(`UPDATE support_reply_drafts SET status = $2 WHERE id = $1 AND status = 'draft' RETURNING *`, [id, status]);
    return r.rows[0] ? asReply(r.rows[0]) : null;
  }
}
