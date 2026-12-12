import { randomUUID } from 'node:crypto';
import type { Queryable } from '../safety/counter-store.js';
import type { MailboxAccess, MailboxKind, MailboxMemberRow, MailboxRow, PersonKind, PersonRef } from './model.js';

export type SetMemberResult = 'added' | 'updated' | 'unknown_mailbox' | 'unknown_person' | 'archived' | 'agent_cannot_manage';

export interface CreateMailboxInput {
  code: string;
  name: string;
  kind: MailboxKind;
  positionId: string | null;
  createdBy: string | null;
}

export interface MailboxStore {
  create(input: CreateMailboxInput): Promise<MailboxRow | 'duplicate_code'>;
  get(id: string): Promise<MailboxRow | null>;
  list(): Promise<MailboxRow[]>;
  members(mailboxId: string): Promise<MailboxMemberRow[]>;
  setMember(mailboxId: string, personId: string, access: MailboxAccess, addedBy: string | null): Promise<SetMemberResult>;
  removeMember(mailboxId: string, personId: string): Promise<boolean>;
  archive(id: string): Promise<MailboxRow | null>;
  person(id: string): Promise<PersonRef | null>;
  /** Aktywne osoby na stanowisku (odbiorcy skrzynki funkcyjnej). */
  peopleAtPosition(positionId: string): Promise<PersonRef[]>;
}

export class InMemoryMailboxStore implements MailboxStore {
  private readonly boxes = new Map<string, MailboxRow>();
  private readonly mem = new Map<string, Map<string, MailboxMemberRow>>();
  constructor(private readonly people: ReadonlyMap<string, PersonRef> = new Map()) {}

  async create(i: CreateMailboxInput): Promise<MailboxRow | 'duplicate_code'> {
    if ([...this.boxes.values()].some((b) => b.code === i.code)) return 'duplicate_code';
    const row: MailboxRow = { id: randomUUID(), code: i.code, name: i.name, kind: i.kind, positionId: i.positionId, status: 'active' };
    this.boxes.set(row.id, row);
    this.mem.set(row.id, new Map());
    return { ...row };
  }
  async get(id: string): Promise<MailboxRow | null> {
    const b = this.boxes.get(id);
    return b ? { ...b } : null;
  }
  async list(): Promise<MailboxRow[]> {
    return [...this.boxes.values()].map((b) => ({ ...b }));
  }
  async members(id: string): Promise<MailboxMemberRow[]> {
    return [...(this.mem.get(id)?.values() ?? [])].map((m) => ({ ...m }));
  }
  async setMember(id: string, personId: string, access: MailboxAccess): Promise<SetMemberResult> {
    const b = this.boxes.get(id);
    if (!b) return 'unknown_mailbox';
    const p = this.people.get(personId);
    if (!p) return 'unknown_person';
    if (b.status === 'archived') return 'archived';
    if (p.kind === 'agent' && access === 'manage') return 'agent_cannot_manage';
    const m = this.mem.get(id)!;
    const had = m.has(personId);
    m.set(personId, { personId, kind: p.kind, access });
    return had ? 'updated' : 'added';
  }
  async removeMember(id: string, personId: string): Promise<boolean> {
    return this.mem.get(id)?.delete(personId) ?? false;
  }
  async archive(id: string): Promise<MailboxRow | null> {
    const b = this.boxes.get(id);
    if (!b) return null;
    b.status = 'archived';
    return { ...b };
  }
  async person(id: string): Promise<PersonRef | null> {
    return this.people.get(id) ?? null;
  }
  async peopleAtPosition(positionId: string): Promise<PersonRef[]> {
    return [...this.people.values()].filter((p) => p.positionId === positionId);
  }
}

const toBox = (x: Record<string, unknown>): MailboxRow => ({
  id: String(x['id']),
  code: String(x['code']),
  name: String(x['name']),
  kind: x['kind'] as MailboxKind,
  positionId: x['position_id'] ? String(x['position_id']) : null,
  status: x['status'] as MailboxRow['status'],
});
const COLS = 'id, code, name, kind, position_id, status';

export class PgMailboxStore implements MailboxStore {
  constructor(private readonly db: Queryable) {}

  async create(i: CreateMailboxInput): Promise<MailboxRow | 'duplicate_code'> {
    const r = await this.db.query(
      `INSERT INTO shared_mailboxes (code, name, kind, position_id, created_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (code) DO NOTHING RETURNING ${COLS}`,
      [i.code, i.name, i.kind, i.positionId, i.createdBy],
    );
    return r.rows[0] ? toBox(r.rows[0]) : 'duplicate_code';
  }
  async get(id: string): Promise<MailboxRow | null> {
    const r = await this.db.query(`SELECT ${COLS} FROM shared_mailboxes WHERE id = $1`, [id]);
    return r.rows[0] ? toBox(r.rows[0]) : null;
  }
  async list(): Promise<MailboxRow[]> {
    const r = await this.db.query(`SELECT ${COLS} FROM shared_mailboxes ORDER BY created_at, id`);
    return r.rows.map(toBox);
  }
  async members(id: string): Promise<MailboxMemberRow[]> {
    const r = await this.db.query(
      `SELECT m.person_id, m.access, p.kind FROM shared_mailbox_members m JOIN people p ON p.id = m.person_id
        WHERE m.mailbox_id = $1 ORDER BY m.added_at, m.person_id`,
      [id],
    );
    return r.rows.map((x) => ({ personId: String(x['person_id']), kind: x['kind'] as PersonKind, access: x['access'] as MailboxAccess }));
  }
  async setMember(id: string, personId: string, access: MailboxAccess, addedBy: string | null): Promise<SetMemberResult> {
    const b = await this.get(id);
    if (!b) return 'unknown_mailbox';
    const p = await this.person(personId);
    if (!p) return 'unknown_person';
    if (b.status === 'archived') return 'archived';
    if (p.kind === 'agent' && access === 'manage') return 'agent_cannot_manage';
    const r = await this.db.query(
      `INSERT INTO shared_mailbox_members (mailbox_id, person_id, access, added_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (mailbox_id, person_id) DO UPDATE SET access = EXCLUDED.access RETURNING (xmax = 0) AS inserted`,
      [id, personId, access, addedBy],
    );
    return r.rows[0]?.['inserted'] === true ? 'added' : 'updated';
  }
  async removeMember(id: string, personId: string): Promise<boolean> {
    const r = await this.db.query('DELETE FROM shared_mailbox_members WHERE mailbox_id = $1 AND person_id = $2 RETURNING 1', [id, personId]);
    return r.rows.length > 0;
  }
  async archive(id: string): Promise<MailboxRow | null> {
    const r = await this.db.query(
      `UPDATE shared_mailboxes SET status = 'archived', archived_at = COALESCE(archived_at, now()) WHERE id = $1 RETURNING ${COLS}`,
      [id],
    );
    return r.rows[0] ? toBox(r.rows[0]) : null;
  }
  async person(id: string): Promise<PersonRef | null> {
    const r = await this.db.query('SELECT id, kind, position_id FROM people WHERE id = $1', [id]);
    const x = r.rows[0];
    return x ? { id: String(x['id']), kind: x['kind'] as PersonKind, positionId: x['position_id'] ? String(x['position_id']) : null } : null;
  }
  async peopleAtPosition(positionId: string): Promise<PersonRef[]> {
    const r = await this.db.query('SELECT id, kind FROM people WHERE position_id = $1 AND is_active ORDER BY id', [positionId]);
    return r.rows.map((x) => ({ id: String(x['id']), kind: x['kind'] as PersonKind, positionId }));
  }
}
