import { createHash } from 'node:crypto';
import type { AuditSink } from '@acos/contracts';
import type { Queryable } from '../safety/counter-store.js';

/**
 * M3-T07: zapis recznej korekty pola wyciagnietego z dokumentu (Visual Evidence).
 * W bazie i audycie laduja WYLACZNIE hashe starej i nowej wartosci oraz pii_ref; wartosci jawne nie sa zapisywane.
 */
export interface FieldEditRecord {
  id: string;
  entity: string;
  entityId: string;
  field: string;
  oldHash: string;
  newHash: string;
  piiRef: string | null;
  editedBy: string;
}

export interface FieldEditStore {
  insert(rec: Omit<FieldEditRecord, 'id'>): Promise<FieldEditRecord>;
  listByEntity(entity: string, entityId: string): Promise<FieldEditRecord[]>;
}

/** Port inboxu: pozycja wraca do skrzynki jako zmieniona po edycji. */
export interface InboxChangeMarker {
  markChanged(entity: string, entityId: string, field: string): Promise<void>;
}

export class FieldEditError extends Error {
  constructor(
    readonly code: 'unchanged' | 'name_invalid',
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'FieldEditError';
  }
}

export function hashFieldValue(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export class InMemoryFieldEditStore implements FieldEditStore {
  readonly records: FieldEditRecord[] = [];
  async insert(rec: Omit<FieldEditRecord, 'id'>): Promise<FieldEditRecord> {
    const row = { ...rec, id: `fe-${this.records.length + 1}` };
    this.records.push(row);
    return row;
  }
  async listByEntity(entity: string, entityId: string): Promise<FieldEditRecord[]> {
    return this.records.filter((r) => r.entity === entity && r.entityId === entityId);
  }
}

export class PgFieldEditStore implements FieldEditStore {
  constructor(private readonly db: Queryable) {}

  private map(row: Record<string, unknown>): FieldEditRecord {
    return {
      id: String(row['id']),
      entity: String(row['entity']),
      entityId: String(row['entity_id']),
      field: String(row['field']),
      oldHash: String(row['old_hash']),
      newHash: String(row['new_hash']),
      piiRef: row['pii_ref'] === null ? null : String(row['pii_ref']),
      editedBy: String(row['edited_by']),
    };
  }

  async insert(rec: Omit<FieldEditRecord, 'id'>): Promise<FieldEditRecord> {
    const r = await this.db.query(
      `INSERT INTO field_edits (entity, entity_id, field, old_hash, new_hash, pii_ref, edited_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [rec.entity, rec.entityId, rec.field, rec.oldHash, rec.newHash, rec.piiRef, rec.editedBy],
    );
    return { ...rec, id: String((r.rows[0] as Record<string, unknown>)['id']) };
  }

  async listByEntity(entity: string, entityId: string): Promise<FieldEditRecord[]> {
    const r = await this.db.query('SELECT * FROM field_edits WHERE entity = $1 AND entity_id = $2 ORDER BY edited_at', [
      entity,
      entityId,
    ]);
    return (r.rows as Record<string, unknown>[]).map((row) => this.map(row));
  }
}

export interface FieldEditInput {
  entity: string;
  entityId: string;
  field: string;
  oldValue: string;
  newValue: string;
  /** Referencja do pii_vault, gdy wartosc jest PII (np. IBAN, nazwa osoby). */
  piiRef?: string;
  actorId: string;
}

const NAME = /^[a-z0-9_.]{1,64}$/;

export class FieldEditService {
  constructor(private readonly d: { store: FieldEditStore; audit: AuditSink; inbox: InboxChangeMarker }) {}

  async recordEdit(i: FieldEditInput): Promise<FieldEditRecord> {
    if (!NAME.test(i.entity) || !NAME.test(i.field)) throw new FieldEditError('name_invalid');
    const oldHash = hashFieldValue(i.oldValue);
    const newHash = hashFieldValue(i.newValue);
    if (oldHash === newHash) throw new FieldEditError('unchanged');
    const rec = await this.d.store.insert({
      entity: i.entity,
      entityId: i.entityId,
      field: i.field,
      oldHash,
      newHash,
      piiRef: i.piiRef ?? null,
      editedBy: i.actorId,
    });
    await this.d.audit.append({
      actor: { kind: 'human', id: i.actorId },
      action: 'p2p.field_edit.recorded',
      meta: { subject_id: i.entityId, target_id: rec.id, kind: i.field, result: 'edited' },
      ...(i.piiRef ? { piiRef: i.piiRef } : {}),
    });
    await this.d.inbox.markChanged(i.entity, i.entityId, i.field);
    return rec;
  }
}
