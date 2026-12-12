import { randomUUID } from 'node:crypto';
import type { Queryable } from '../safety/counter-store.js';
import type { PreparedMessage } from './adapter.js';

export type DispatchStatus = 'draft' | 'sent' | 'blocked' | 'failed' | 'cancelled';
export type ChannelMode = 'draft' | 'execute';

export interface DispatchRecord {
  id: string;
  channel: string;
  agentId: string;
  status: DispatchStatus;
  executeRequested: boolean;
  reasonCode: string | null;
  externalRef: string | null;
  draftRef: string;
  approvalId: string | null;
}

export interface DispatchStore {
  create(r: Omit<DispatchRecord, 'id'>): Promise<DispatchRecord>;
  get(id: string): Promise<DispatchRecord | null>;
  update(id: string, patch: Partial<Omit<DispatchRecord, 'id'>>): Promise<DispatchRecord>;
}

// Tresc draftu (moze zawierac PII): w produkcji pii_vault, tu abstrakcja.
export interface DraftContentStore {
  put(p: PreparedMessage): Promise<string>;
  get(ref: string): Promise<PreparedMessage | null>;
}

// Tryb kanalu z connector_settings (connector = kod kanalu, direction out). Brak wiersza = draft.
export interface ChannelModeReader {
  modeOf(channel: string): Promise<ChannelMode>;
}

export class InMemoryDispatchStore implements DispatchStore {
  readonly rows = new Map<string, DispatchRecord>();
  async create(r: Omit<DispatchRecord, 'id'>): Promise<DispatchRecord> {
    const rec = { ...r, id: randomUUID() };
    this.rows.set(rec.id, rec);
    return { ...rec };
  }
  async get(id: string): Promise<DispatchRecord | null> {
    const r = this.rows.get(id);
    return r ? { ...r } : null;
  }
  async update(id: string, patch: Partial<Omit<DispatchRecord, 'id'>>): Promise<DispatchRecord> {
    const r = this.rows.get(id);
    if (!r) throw new Error(`Brak wysylki ${id}`);
    const next = { ...r, ...patch };
    this.rows.set(id, next);
    return { ...next };
  }
}

export class InMemoryDraftContentStore implements DraftContentStore {
  private readonly rows = new Map<string, PreparedMessage>();
  async put(p: PreparedMessage): Promise<string> {
    const ref = randomUUID();
    this.rows.set(ref, p);
    return ref;
  }
  async get(ref: string): Promise<PreparedMessage | null> {
    return this.rows.get(ref) ?? null;
  }
}

export class InMemoryChannelModes implements ChannelModeReader {
  readonly modes = new Map<string, ChannelMode>();
  async modeOf(channel: string): Promise<ChannelMode> {
    return this.modes.get(channel) ?? 'draft';
  }
}

export class PgChannelModes implements ChannelModeReader {
  constructor(private readonly db: Queryable) {}
  async modeOf(channel: string): Promise<ChannelMode> {
    const res = await this.db.query(
      `SELECT mode FROM connector_settings WHERE connector = $1 AND direction = 'out'`,
      [channel],
    );
    return res.rows[0]?.['mode'] === 'execute' ? 'execute' : 'draft';
  }
}

const COLS = 'id, channel, agent_id, status, execute_requested, reason_code, external_ref, draft_ref, approval_id';
const toRec = (r: Record<string, unknown>): DispatchRecord => ({
  id: String(r['id']),
  channel: String(r['channel']),
  agentId: String(r['agent_id']),
  status: r['status'] as DispatchStatus,
  executeRequested: Boolean(r['execute_requested']),
  reasonCode: (r['reason_code'] as string | null) ?? null,
  externalRef: (r['external_ref'] as string | null) ?? null,
  draftRef: String(r['draft_ref']),
  approvalId: (r['approval_id'] as string | null) ?? null,
});

const COLUMN_OF: Record<string, string> = {
  status: 'status',
  executeRequested: 'execute_requested',
  reasonCode: 'reason_code',
  externalRef: 'external_ref',
  approvalId: 'approval_id',
};

export class PgDispatchStore implements DispatchStore {
  constructor(private readonly db: Queryable) {}

  async create(r: Omit<DispatchRecord, 'id'>): Promise<DispatchRecord> {
    const res = await this.db.query(
      `INSERT INTO channel_dispatches (channel, agent_id, status, execute_requested, reason_code, external_ref, draft_ref, approval_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${COLS}`,
      [r.channel, r.agentId, r.status, r.executeRequested, r.reasonCode, r.externalRef, r.draftRef, r.approvalId],
    );
    return toRec(res.rows[0]!);
  }

  async get(id: string): Promise<DispatchRecord | null> {
    const res = await this.db.query(`SELECT ${COLS} FROM channel_dispatches WHERE id = $1`, [id]);
    return res.rows[0] ? toRec(res.rows[0]) : null;
  }

  async update(id: string, patch: Partial<Omit<DispatchRecord, 'id'>>): Promise<DispatchRecord> {
    const sets: string[] = ['updated_at = now()'];
    const vals: unknown[] = [id];
    for (const [k, v] of Object.entries(patch)) {
      const col = COLUMN_OF[k];
      if (!col) throw new Error(`Pole ${k} nie podlega aktualizacji`);
      vals.push(v);
      sets.push(`${col} = $${vals.length}`);
    }
    const res = await this.db.query(
      `UPDATE channel_dispatches SET ${sets.join(', ')} WHERE id = $1 RETURNING ${COLS}`,
      vals,
    );
    if (!res.rows[0]) throw new Error(`Brak wysylki ${id}`);
    return toRec(res.rows[0]);
  }
}
