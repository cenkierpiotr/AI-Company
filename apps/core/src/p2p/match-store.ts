import type { Queryable } from '../safety/counter-store.js';
import type { MatchMeta, MatchOutcome } from './match3way.js';

export interface MatchRecord {
  id: string;
  invoiceId: string;
  purchaseOrderId: string | null;
  outcome: MatchOutcome;
  meta: MatchMeta;
}

export interface MatchStore {
  insert(invoiceId: string, purchaseOrderId: string | null, outcome: Readonly<MatchOutcome>): Promise<string>;
  /** Jedyna dozwolona zmiana wiersza: meta (wyjasnienie). Nie dotyka result. */
  setMeta(id: string, meta: MatchMeta): Promise<void>;
}

export class InMemoryMatchStore implements MatchStore {
  readonly records = new Map<string, MatchRecord>();
  private seq = 0;
  async insert(invoiceId: string, purchaseOrderId: string | null, outcome: Readonly<MatchOutcome>): Promise<string> {
    const id = `match-${++this.seq}`;
    this.records.set(id, { id, invoiceId, purchaseOrderId, outcome: structuredClone(outcome), meta: {} });
    return id;
  }
  async setMeta(id: string, meta: MatchMeta): Promise<void> {
    const r = this.records.get(id);
    if (r) r.meta = { ...meta };
  }
}

/** Implementacja Pg (kolumny jak w migracji 0070); testowana na atrapie, int na serwerze testowym. */
export class PgMatchStore implements MatchStore {
  constructor(private readonly db: Queryable) {}
  async insert(invoiceId: string, purchaseOrderId: string | null, o: Readonly<MatchOutcome>): Promise<string> {
    const r = await this.db.query(
      `INSERT INTO matches (invoice_id, purchase_order_id, result, mismatch_fields, missing_docs, category, tolerance_version)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7) RETURNING id`,
      [invoiceId, purchaseOrderId, o.result, JSON.stringify(o.mismatches), JSON.stringify(o.missing), o.category, o.toleranceVersion],
    );
    return String((r.rows[0] as Record<string, unknown>)['id']);
  }
  async setMeta(id: string, meta: MatchMeta): Promise<void> {
    await this.db.query('UPDATE matches SET meta = $2::jsonb WHERE id = $1', [id, JSON.stringify(meta)]);
  }
}
