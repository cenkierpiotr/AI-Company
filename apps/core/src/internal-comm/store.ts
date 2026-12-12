import type { TaintLevel } from '@acos/contracts';
import type { Queryable } from '../safety/counter-store.js';

export type PartyKind = 'human' | 'agent';
export interface Party {
  kind: PartyKind;
  id: string;
}

export type ThreadStatus = 'open' | 'paused' | 'closed';
export interface ThreadRow {
  id: string;
  subject: string;
  teamId: string | null;
  createdBy: string;
  status: ThreadStatus;
  pausedReason: string | null;
  pausedAtMs: number | null;
}

// Rodowod wiadomosci: wylacznie metadane (bez tresci), dane osobowe zyja w evt.internal.message.
export interface LineageRecord {
  id: string;
  threadId: string;
  causationId: string;
  depth: number;
  from: Party;
  to: Party;
  taint: TaintLevel;
}

export interface InternalCommStore {
  createThread(t: { id: string; subject: string; teamId: string | null; createdBy: string }): Promise<void>;
  getThread(id: string): Promise<ThreadRow | null>;
  addParticipant(threadId: string, p: Party): Promise<void>;
  isParticipant(threadId: string, p: Party): Promise<boolean>;
  pauseThread(id: string, reason: string, atMs: number): Promise<void>;
  recordMessage(r: LineageRecord): Promise<void>;
  getLineage(id: string): Promise<LineageRecord | null>;
  findByCausation(threadId: string, causationId: string): Promise<LineageRecord[]>;
}

export class InMemoryInternalCommStore implements InternalCommStore {
  private readonly threads = new Map<string, ThreadRow>();
  private readonly parts = new Set<string>();
  private readonly lineage = new Map<string, LineageRecord>();

  async createThread(t: { id: string; subject: string; teamId: string | null; createdBy: string }): Promise<void> {
    this.threads.set(t.id, { ...t, status: 'open', pausedReason: null, pausedAtMs: null });
  }
  async getThread(id: string): Promise<ThreadRow | null> {
    const t = this.threads.get(id);
    return t ? { ...t } : null;
  }
  async addParticipant(threadId: string, p: Party): Promise<void> {
    this.parts.add(`${threadId}:${p.kind}:${p.id}`);
  }
  async isParticipant(threadId: string, p: Party): Promise<boolean> {
    return this.parts.has(`${threadId}:${p.kind}:${p.id}`);
  }
  async pauseThread(id: string, reason: string, atMs: number): Promise<void> {
    const t = this.threads.get(id);
    if (!t) throw new Error(`Brak watku ${id}`);
    t.status = 'paused';
    t.pausedReason = reason;
    t.pausedAtMs = atMs;
  }
  async recordMessage(r: LineageRecord): Promise<void> {
    this.lineage.set(r.id, { ...r });
  }
  async getLineage(id: string): Promise<LineageRecord | null> {
    const r = this.lineage.get(id);
    return r ? { ...r } : null;
  }
  async findByCausation(threadId: string, causationId: string): Promise<LineageRecord[]> {
    return [...this.lineage.values()].filter((r) => r.threadId === threadId && r.causationId === causationId);
  }
}

export class PgInternalCommStore implements InternalCommStore {
  constructor(private readonly db: Queryable) {}

  async createThread(t: { id: string; subject: string; teamId: string | null; createdBy: string }): Promise<void> {
    await this.db.query(
      'INSERT INTO internal_threads (id, subject, team_id, created_by) VALUES ($1, $2, $3, $4)',
      [t.id, t.subject, t.teamId, t.createdBy],
    );
  }
  async getThread(id: string): Promise<ThreadRow | null> {
    const { rows } = await this.db.query(
      `SELECT id, subject, team_id, created_by, status, paused_reason,
              (EXTRACT(EPOCH FROM paused_at) * 1000)::bigint AS paused_ms
       FROM internal_threads WHERE id = $1`,
      [id],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      id: String(r['id']),
      subject: String(r['subject']),
      teamId: r['team_id'] === null ? null : String(r['team_id']),
      createdBy: String(r['created_by']),
      status: r['status'] as ThreadStatus,
      pausedReason: r['paused_reason'] === null ? null : String(r['paused_reason']),
      pausedAtMs: r['paused_ms'] === null ? null : Number(r['paused_ms']),
    };
  }
  async addParticipant(threadId: string, p: Party): Promise<void> {
    await this.db.query(
      `INSERT INTO thread_participants (thread_id, participant_kind, participant_id) VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      [threadId, p.kind, p.id],
    );
  }
  async isParticipant(threadId: string, p: Party): Promise<boolean> {
    const { rows } = await this.db.query(
      'SELECT 1 FROM thread_participants WHERE thread_id = $1 AND participant_kind = $2 AND participant_id = $3',
      [threadId, p.kind, p.id],
    );
    return rows.length > 0;
  }
  async pauseThread(id: string, reason: string, atMs: number): Promise<void> {
    await this.db.query(
      `UPDATE internal_threads SET status = 'paused', paused_reason = $2, paused_at = to_timestamp($3 / 1000.0)
       WHERE id = $1`,
      [id, reason, atMs],
    );
  }
  async recordMessage(r: LineageRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO internal_message_lineage
         (id, thread_id, causation_id, depth, from_kind, from_id, to_kind, to_id, taint)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [r.id, r.threadId, r.causationId, r.depth, r.from.kind, r.from.id, r.to.kind, r.to.id, r.taint],
    );
  }
  async getLineage(id: string): Promise<LineageRecord | null> {
    const { rows } = await this.db.query('SELECT * FROM internal_message_lineage WHERE id = $1', [id]);
    return rows[0] ? toLineage(rows[0]) : null;
  }
  async findByCausation(threadId: string, causationId: string): Promise<LineageRecord[]> {
    const { rows } = await this.db.query(
      'SELECT * FROM internal_message_lineage WHERE thread_id = $1 AND causation_id = $2',
      [threadId, causationId],
    );
    return rows.map(toLineage);
  }
}

function toLineage(r: Record<string, unknown>): LineageRecord {
  return {
    id: String(r['id']),
    threadId: String(r['thread_id']),
    causationId: String(r['causation_id']),
    depth: Number(r['depth']),
    from: { kind: r['from_kind'] as PartyKind, id: String(r['from_id']) },
    to: { kind: r['to_kind'] as PartyKind, id: String(r['to_id']) },
    taint: r['taint'] as TaintLevel,
  };
}
