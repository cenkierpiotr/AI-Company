import { randomUUID } from 'node:crypto';
import type { Queryable } from '../safety/counter-store.js';
import type { QueuePriority, SlaMap } from './sla.js';

export type ItemState = 'open' | 'done' | 'cancelled';

export interface QueueRow {
  id: string;
  name: string;
  mailboxId: string;
  archived: boolean;
  sla: SlaMap;
}

export interface ItemRow {
  id: string;
  queueId: string;
  taskId: string | null;
  kind: string;
  priority: QueuePriority;
  state: ItemState;
  assigneePersonId: string | null;
  createdAt: Date;
  dueAt: Date;
  slaBreachedAt: Date | null;
}

export interface AssignmentRow {
  itemId: string;
  fromPerson: string | null;
  toPerson: string | null;
  changedBy: string;
  changedAt: Date;
}

export type NewItem = Omit<ItemRow, 'id' | 'slaBreachedAt' | 'state' | 'assigneePersonId'>;
export type AssignResult = AssignmentRow | 'unknown_item' | 'closed' | 'unknown_person';

export interface QueueRepo {
  createQueue(input: { name: string; mailboxId: string; sla: SlaMap }): Promise<QueueRow | 'mailbox_taken'>;
  getQueue(id: string): Promise<QueueRow | null>;
  queueByMailbox(mailboxId: string): Promise<QueueRow | null>;
  listQueues(): Promise<QueueRow[]>;
  insertItem(row: NewItem): Promise<ItemRow>;
  getItem(id: string): Promise<ItemRow | null>;
  listItems(queueId: string, state?: ItemState): Promise<ItemRow[]>;
  assign(itemId: string, to: string | null, by: string, at: Date): Promise<AssignResult>;
  assignments(itemId: string): Promise<AssignmentRow[]>;
  /** Idempotentnie oznacza naruszenie; true tylko dla pierwszego oznaczenia otwartej pozycji. */
  markBreached(itemId: string, at: Date): Promise<boolean>;
  /** Otwarte, nienaruszone pozycje z terminem <= now. */
  dueItems(now: Date): Promise<ItemRow[]>;
  openItems(): Promise<ItemRow[]>;
  close(itemId: string, state: 'done' | 'cancelled', at: Date): Promise<boolean>;
}

const cq = (q: QueueRow): QueueRow => ({ ...q, sla: { ...q.sla } });

export class InMemoryQueueRepo implements QueueRepo {
  private readonly queues = new Map<string, QueueRow>();
  private readonly items = new Map<string, ItemRow>();
  private readonly log: AssignmentRow[] = [];
  constructor(private readonly people: ReadonlySet<string> = new Set()) {}

  async createQueue(input: { name: string; mailboxId: string; sla: SlaMap }): Promise<QueueRow | 'mailbox_taken'> {
    for (const q of this.queues.values()) if (!q.archived && q.mailboxId === input.mailboxId) return 'mailbox_taken';
    const q: QueueRow = { id: randomUUID(), name: input.name, mailboxId: input.mailboxId, archived: false, sla: { ...input.sla } };
    this.queues.set(q.id, q);
    return cq(q);
  }
  async getQueue(id: string): Promise<QueueRow | null> {
    const q = this.queues.get(id);
    return q ? cq(q) : null;
  }
  async queueByMailbox(mailboxId: string): Promise<QueueRow | null> {
    for (const q of this.queues.values()) if (!q.archived && q.mailboxId === mailboxId) return cq(q);
    return null;
  }
  async listQueues(): Promise<QueueRow[]> {
    return [...this.queues.values()].map(cq);
  }
  async insertItem(row: NewItem): Promise<ItemRow> {
    const it: ItemRow = { ...row, id: randomUUID(), state: 'open', assigneePersonId: null, slaBreachedAt: null };
    this.items.set(it.id, it);
    return { ...it };
  }
  async getItem(id: string): Promise<ItemRow | null> {
    const it = this.items.get(id);
    return it ? { ...it } : null;
  }
  async listItems(queueId: string, state?: ItemState): Promise<ItemRow[]> {
    return [...this.items.values()].filter((i) => i.queueId === queueId && (!state || i.state === state)).map((i) => ({ ...i }));
  }
  async assign(itemId: string, to: string | null, by: string, at: Date): Promise<AssignResult> {
    const it = this.items.get(itemId);
    if (!it) return 'unknown_item';
    if (it.state !== 'open') return 'closed';
    if (to !== null && !this.people.has(to)) return 'unknown_person';
    const a: AssignmentRow = { itemId, fromPerson: it.assigneePersonId, toPerson: to, changedBy: by, changedAt: at };
    it.assigneePersonId = to;
    this.log.push(a);
    return { ...a };
  }
  async assignments(itemId: string): Promise<AssignmentRow[]> {
    return this.log.filter((a) => a.itemId === itemId).map((a) => ({ ...a }));
  }
  async markBreached(itemId: string, at: Date): Promise<boolean> {
    const it = this.items.get(itemId);
    if (!it || it.state !== 'open' || it.slaBreachedAt) return false;
    it.slaBreachedAt = at;
    return true;
  }
  async dueItems(now: Date): Promise<ItemRow[]> {
    return [...this.items.values()]
      .filter((i) => i.state === 'open' && !i.slaBreachedAt && i.dueAt.getTime() <= now.getTime())
      .map((i) => ({ ...i }));
  }
  async openItems(): Promise<ItemRow[]> {
    return [...this.items.values()].filter((i) => i.state === 'open').map((i) => ({ ...i }));
  }
  async close(itemId: string, state: 'done' | 'cancelled'): Promise<boolean> {
    const it = this.items.get(itemId);
    if (!it || it.state !== 'open') return false;
    it.state = state;
    return true;
  }
}

const PRIOS: readonly QueuePriority[] = ['low', 'normal', 'high', 'urgent'];
const opt = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

export class PgQueueRepo implements QueueRepo {
  constructor(private readonly db: Queryable) {}

  private async slaOf(ids: string[]): Promise<Map<string, SlaMap>> {
    const out = new Map<string, SlaMap>();
    if (ids.length === 0) return out;
    const r = await this.db.query('SELECT queue_id, priority, sla_minutes FROM dept_queue_sla WHERE queue_id = ANY($1::uuid[])', [ids]);
    for (const x of r.rows) {
      const k = String(x['queue_id']);
      const m = out.get(k) ?? {};
      m[String(x['priority']) as QueuePriority] = Number(x['sla_minutes']);
      out.set(k, m);
    }
    return out;
  }
  private toQueue(x: Record<string, unknown>, sla: SlaMap): QueueRow {
    return { id: String(x['id']), name: String(x['name']), mailboxId: String(x['mailbox_id']), archived: x['archived_at'] != null, sla };
  }

  async createQueue(input: { name: string; mailboxId: string; sla: SlaMap }): Promise<QueueRow | 'mailbox_taken'> {
    const taken = await this.db.query('SELECT 1 FROM dept_queues WHERE mailbox_id = $1 AND archived_at IS NULL', [input.mailboxId]);
    if (taken.rows.length > 0) return 'mailbox_taken';
    const r = await this.db.query('INSERT INTO dept_queues (name, mailbox_id) VALUES ($1, $2) RETURNING id, name, mailbox_id, archived_at', [
      input.name,
      input.mailboxId,
    ]);
    const row = r.rows[0] as Record<string, unknown>;
    for (const p of PRIOS) {
      const m = input.sla[p];
      if (m !== undefined) await this.db.query('INSERT INTO dept_queue_sla (queue_id, priority, sla_minutes) VALUES ($1, $2, $3)', [row['id'], p, m]);
    }
    return this.toQueue(row, { ...input.sla });
  }
  async getQueue(id: string): Promise<QueueRow | null> {
    const r = await this.db.query('SELECT id, name, mailbox_id, archived_at FROM dept_queues WHERE id = $1', [id]);
    const row = r.rows[0];
    return row ? this.toQueue(row, (await this.slaOf([id])).get(id) ?? {}) : null;
  }
  async queueByMailbox(mailboxId: string): Promise<QueueRow | null> {
    const r = await this.db.query('SELECT id, name, mailbox_id, archived_at FROM dept_queues WHERE mailbox_id = $1 AND archived_at IS NULL', [mailboxId]);
    const row = r.rows[0];
    if (!row) return null;
    const id = String(row['id']);
    return this.toQueue(row, (await this.slaOf([id])).get(id) ?? {});
  }
  async listQueues(): Promise<QueueRow[]> {
    const r = await this.db.query('SELECT id, name, mailbox_id, archived_at FROM dept_queues ORDER BY created_at, id');
    const sla = await this.slaOf(r.rows.map((x) => String(x['id'])));
    return r.rows.map((x) => this.toQueue(x, sla.get(String(x['id'])) ?? {}));
  }

  private static readonly COLS = 'id, queue_id, task_id, kind, priority, state, assignee_person_id, created_at, due_at, sla_breached_at';
  private toItem(x: Record<string, unknown>): ItemRow {
    const d = (v: unknown): Date => new Date(v as string | Date);
    return {
      id: String(x['id']),
      queueId: String(x['queue_id']),
      taskId: opt(x['task_id']),
      kind: String(x['kind']),
      priority: String(x['priority']) as QueuePriority,
      state: String(x['state']) as ItemState,
      assigneePersonId: opt(x['assignee_person_id']),
      createdAt: d(x['created_at']),
      dueAt: d(x['due_at']),
      slaBreachedAt: x['sla_breached_at'] == null ? null : d(x['sla_breached_at']),
    };
  }

  async insertItem(row: NewItem): Promise<ItemRow> {
    const r = await this.db.query(
      `INSERT INTO dept_queue_items (queue_id, task_id, kind, priority, created_at, due_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${PgQueueRepo.COLS}`,
      [row.queueId, row.taskId, row.kind, row.priority, row.createdAt, row.dueAt],
    );
    return this.toItem(r.rows[0] as Record<string, unknown>);
  }
  async getItem(id: string): Promise<ItemRow | null> {
    const r = await this.db.query(`SELECT ${PgQueueRepo.COLS} FROM dept_queue_items WHERE id = $1`, [id]);
    return r.rows[0] ? this.toItem(r.rows[0]) : null;
  }
  async listItems(queueId: string, state?: ItemState): Promise<ItemRow[]> {
    const r = await this.db.query(
      `SELECT ${PgQueueRepo.COLS} FROM dept_queue_items WHERE queue_id = $1 AND ($2::text IS NULL OR state = $2) ORDER BY due_at, id`,
      [queueId, state ?? null],
    );
    return r.rows.map((x) => this.toItem(x));
  }
  async assign(itemId: string, to: string | null, by: string, at: Date): Promise<AssignResult> {
    const cur = await this.db.query('SELECT state, assignee_person_id FROM dept_queue_items WHERE id = $1 FOR UPDATE', [itemId]);
    const row = cur.rows[0];
    if (!row) return 'unknown_item';
    if (row['state'] !== 'open') return 'closed';
    if (to !== null) {
      const p = await this.db.query('SELECT 1 FROM people WHERE id = $1', [to]);
      if (p.rows.length === 0) return 'unknown_person';
    }
    const from = opt(row['assignee_person_id']);
    await this.db.query('UPDATE dept_queue_items SET assignee_person_id = $2 WHERE id = $1', [itemId, to]);
    await this.db.query('INSERT INTO dept_queue_assignments (item_id, from_person, to_person, changed_by, changed_at) VALUES ($1,$2,$3,$4,$5)', [
      itemId,
      from,
      to,
      by,
      at,
    ]);
    return { itemId, fromPerson: from, toPerson: to, changedBy: by, changedAt: at };
  }
  async assignments(itemId: string): Promise<AssignmentRow[]> {
    const r = await this.db.query(
      'SELECT item_id, from_person, to_person, changed_by, changed_at FROM dept_queue_assignments WHERE item_id = $1 ORDER BY changed_at, id',
      [itemId],
    );
    return r.rows.map((x) => ({
      itemId: String(x['item_id']),
      fromPerson: opt(x['from_person']),
      toPerson: opt(x['to_person']),
      changedBy: String(x['changed_by']),
      changedAt: new Date(x['changed_at'] as string | Date),
    }));
  }
  async markBreached(itemId: string, at: Date): Promise<boolean> {
    const r = await this.db.query(
      "UPDATE dept_queue_items SET sla_breached_at = $2 WHERE id = $1 AND state = 'open' AND sla_breached_at IS NULL RETURNING 1",
      [itemId, at],
    );
    return r.rows.length > 0;
  }
  async dueItems(now: Date): Promise<ItemRow[]> {
    const r = await this.db.query(
      `SELECT ${PgQueueRepo.COLS} FROM dept_queue_items WHERE state = 'open' AND sla_breached_at IS NULL AND due_at <= $1 ORDER BY due_at, id`,
      [now],
    );
    return r.rows.map((x) => this.toItem(x));
  }
  async openItems(): Promise<ItemRow[]> {
    const r = await this.db.query(`SELECT ${PgQueueRepo.COLS} FROM dept_queue_items WHERE state = 'open' ORDER BY due_at, id`);
    return r.rows.map((x) => this.toItem(x));
  }
  async close(itemId: string, state: 'done' | 'cancelled', at: Date): Promise<boolean> {
    const r = await this.db.query("UPDATE dept_queue_items SET state = $2, closed_at = $3 WHERE id = $1 AND state = 'open' RETURNING 1", [itemId, state, at]);
    return r.rows.length > 0;
  }
}
