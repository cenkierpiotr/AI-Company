import type { Queryable } from '../safety/counter-store.js';
import type { Handover, HandoverStatus, HistoryEntry, PersonInfo } from './types.js';

export interface HandoverRepo {
  getOwner(caseRef: string): Promise<string | null>;
  setOwner(caseRef: string, personId: string, at: Date): Promise<void>;
  insert(h: Handover): Promise<void>;
  get(id: string): Promise<Handover | null>;
  findPending(caseRef: string): Promise<Handover | null>;
  /** Przejscie ze stanu pending; zwraca false gdy wiersz nie byl juz pending. */
  decide(id: string, status: Exclude<HandoverStatus, 'pending'>, by: string, at: Date): Promise<boolean>;
  listForCase(caseRef: string): Promise<Handover[]>;
}

export interface PeopleDirectory {
  get(id: string): Promise<PersonInfo | null>;
}

export interface CaseHistorySource {
  list(caseRef: string): Promise<HistoryEntry[]>;
}

export class InMemoryHandoverRepo implements HandoverRepo {
  private readonly owners = new Map<string, string>();
  private readonly ownerUpdatedAt = new Map<string, Date>();
  private readonly rows = new Map<string, Handover>();

  async getOwner(caseRef: string): Promise<string | null> {
    return this.owners.get(caseRef) ?? null;
  }
  async setOwner(caseRef: string, personId: string, at: Date): Promise<void> {
    this.owners.set(caseRef, personId);
    this.ownerUpdatedAt.set(caseRef, at);
  }
  ownerUpdated(caseRef: string): Date | null {
    return this.ownerUpdatedAt.get(caseRef) ?? null;
  }
  async insert(h: Handover): Promise<void> {
    this.rows.set(h.id, { ...h });
  }
  async get(id: string): Promise<Handover | null> {
    const h = this.rows.get(id);
    return h ? { ...h } : null;
  }
  async findPending(caseRef: string): Promise<Handover | null> {
    for (const h of this.rows.values()) if (h.caseRef === caseRef && h.status === 'pending') return { ...h };
    return null;
  }
  async decide(id: string, status: Exclude<HandoverStatus, 'pending'>, by: string, at: Date): Promise<boolean> {
    const h = this.rows.get(id);
    if (!h || h.status !== 'pending') return false;
    this.rows.set(id, { ...h, status, decidedBy: by, decidedAt: at });
    return true;
  }
  async listForCase(caseRef: string): Promise<Handover[]> {
    return [...this.rows.values()].filter((h) => h.caseRef === caseRef).map((h) => ({ ...h }));
  }
}

export class InMemoryPeopleDirectory implements PeopleDirectory {
  private readonly map = new Map<string, PersonInfo>();
  constructor(people: PersonInfo[] = []) {
    for (const p of people) this.map.set(p.id, p);
  }
  async get(id: string): Promise<PersonInfo | null> {
    return this.map.get(id) ?? null;
  }
}

export class InMemoryCaseHistory implements CaseHistorySource {
  private readonly byCase = new Map<string, HistoryEntry[]>();
  add(caseRef: string, e: HistoryEntry): void {
    this.byCase.set(caseRef, [...(this.byCase.get(caseRef) ?? []), e]);
  }
  async list(caseRef: string): Promise<HistoryEntry[]> {
    return [...(this.byCase.get(caseRef) ?? [])].sort((a, b) => a.at.getTime() - b.at.getTime());
  }
}

interface HandoverDbRow {
  id: string;
  case_ref: string;
  from_person: string;
  to_person: string;
  reason_code: Handover['reasonCode'];
  reason_pii_ref: string | null;
  context: { audit_entry_ids?: string[]; pii_refs?: string[] };
  taint: Handover['taint'];
  taint_sources: string[];
  status: HandoverStatus;
  requested_by: string;
  decided_by: string | null;
  created_at: Date;
  decided_at: Date | null;
}

const COLS = `id, case_ref, from_person, to_person, reason_code, reason_pii_ref, context, taint, taint_sources,
  status, requested_by, decided_by, created_at, decided_at`;

function fromRow(r: HandoverDbRow): Handover {
  return {
    id: r.id,
    caseRef: r.case_ref,
    fromPerson: r.from_person,
    toPerson: r.to_person,
    reasonCode: r.reason_code,
    context: {
      auditEntryIds: r.context.audit_entry_ids ?? [],
      piiRefs: r.context.pii_refs ?? [],
      ...(r.reason_pii_ref ? { reasonPiiRef: r.reason_pii_ref } : {}),
    },
    taint: r.taint,
    taintSources: r.taint_sources,
    status: r.status,
    requestedBy: r.requested_by,
    decidedBy: r.decided_by,
    createdAt: r.created_at,
    decidedAt: r.decided_at,
  };
}

export class PgHandoverRepo implements HandoverRepo {
  constructor(private readonly db: Queryable) {}

  async getOwner(caseRef: string): Promise<string | null> {
    const r = await this.db.query(
      'SELECT owner_person_id FROM case_owners WHERE case_ref = $1', [caseRef]);
    const v = r.rows[0]?.['owner_person_id'];
    return typeof v === 'string' ? v : null;
  }
  async setOwner(caseRef: string, personId: string, at: Date): Promise<void> {
    await this.db.query(
      `INSERT INTO case_owners (case_ref, owner_person_id, updated_at) VALUES ($1, $2, $3)
       ON CONFLICT (case_ref) DO UPDATE SET owner_person_id = EXCLUDED.owner_person_id, updated_at = EXCLUDED.updated_at`,
      [caseRef, personId, at]);
  }
  async insert(h: Handover): Promise<void> {
    await this.db.query(
      `INSERT INTO handovers (id, case_ref, from_person, to_person, reason_code, reason_pii_ref, context, taint,
         taint_sources, status, requested_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9::jsonb, 'pending', $10, $11)`,
      [h.id, h.caseRef, h.fromPerson, h.toPerson, h.reasonCode, h.context.reasonPiiRef ?? null,
        JSON.stringify({ audit_entry_ids: h.context.auditEntryIds, pii_refs: h.context.piiRefs }),
        h.taint, JSON.stringify(h.taintSources), h.requestedBy, h.createdAt]);
  }
  async get(id: string): Promise<Handover | null> {
    const r = await this.db.query(`SELECT ${COLS} FROM handovers WHERE id = $1`, [id]);
    return r.rows[0] ? fromRow(r.rows[0] as unknown as HandoverDbRow) : null;
  }
  async findPending(caseRef: string): Promise<Handover | null> {
    const r = await this.db.query(
      `SELECT ${COLS} FROM handovers WHERE case_ref = $1 AND status = 'pending'`, [caseRef]);
    return r.rows[0] ? fromRow(r.rows[0] as unknown as HandoverDbRow) : null;
  }
  async decide(id: string, status: Exclude<HandoverStatus, 'pending'>, by: string, at: Date): Promise<boolean> {
    const r = await this.db.query(
      `UPDATE handovers SET status = $2, decided_by = $3, decided_at = $4 WHERE id = $1 AND status = 'pending' RETURNING id`,
      [id, status, by, at]);
    return r.rows.length > 0;
  }
  async listForCase(caseRef: string): Promise<Handover[]> {
    const r = await this.db.query(
      `SELECT ${COLS} FROM handovers WHERE case_ref = $1 ORDER BY created_at`, [caseRef]);
    return r.rows.map((x) => fromRow(x as unknown as HandoverDbRow));
  }
}

/** Historia sprawy z audytu: wpisy z meta.subject_id = case_ref (bez tresci, tylko metadane). */
export class PgCaseHistory implements CaseHistorySource {
  constructor(private readonly db: Queryable) {}
  async list(caseRef: string): Promise<HistoryEntry[]> {
    const r = await this.db.query(
      `SELECT seq, action, actor_kind, ts FROM audit_log WHERE meta->>'subject_id' = $1 ORDER BY seq`, [caseRef]);
    return r.rows.map((x) => ({
      id: String(x['seq']),
      action: String(x['action']),
      actorKind: x['actor_kind'] as HistoryEntry['actorKind'],
      at: x['ts'] as Date,
    }));
  }
}

export class PgPeopleDirectory implements PeopleDirectory {
  constructor(private readonly db: Queryable) {}
  async get(id: string): Promise<PersonInfo | null> {
    const r = await this.db.query('SELECT id, kind, is_active FROM people WHERE id = $1', [id]);
    const x = r.rows[0];
    return x ? { id: String(x['id']), kind: x['kind'] as PersonInfo['kind'], isActive: x['is_active'] === true } : null;
  }
}
