import type { Queryable } from '../safety/counter-store.js';
import { insertRow, selectAll } from '../w53-common/pg-rows.js';

// Rejestr odmow usuniecia danych (art. 17 RODO), tabela erasure_refusals (migracja 0520). Tylko dopisywanie.
export type ErasureDecision = 'refused' | 'partial';

export interface ErasureRefusal {
  id: string;
  /** Referencja osoby (pseudonim, nie dane osobowe). */
  subjectRef: string;
  dataCategory: string;
  /** Klasa retencji (klucz STATUTORY_RETENTION_MINIMUMS). */
  retentionClass: string;
  legalBasis: string;
  /** ISO: do kiedy dane musza zostac zachowane. */
  retainedUntil: string;
  decision: ErasureDecision;
  reason: string;
  decidedBy: string;
  createdAt: string;
}

export interface ErasureRefusalStore {
  insert(r: ErasureRefusal): Promise<ErasureRefusal>;
  listBySubject(subjectRef: string): Promise<ErasureRefusal[]>;
  /** Odmowy nadal obowiazujace w danej chwili (retained_until > nowIso). */
  listActive(nowIso: string): Promise<ErasureRefusal[]>;
}

export class InMemoryErasureRefusalStore implements ErasureRefusalStore {
  readonly rows: ErasureRefusal[] = [];
  async insert(r: ErasureRefusal): Promise<ErasureRefusal> {
    this.rows.push(r);
    return r;
  }
  async listBySubject(subjectRef: string): Promise<ErasureRefusal[]> {
    return this.rows.filter((r) => r.subjectRef === subjectRef).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async listActive(nowIso: string): Promise<ErasureRefusal[]> {
    return this.rows.filter((r) => r.retainedUntil > nowIso).sort((a, b) => a.retainedUntil.localeCompare(b.retainedUntil));
  }
}

export class PgErasureRefusalStore implements ErasureRefusalStore {
  constructor(private readonly db: Queryable) {}
  async insert(r: ErasureRefusal): Promise<ErasureRefusal> {
    const row = await insertRow<ErasureRefusal>(this.db, 'erasure_refusals', r);
    if (!row) throw new Error('erasure_refusals: duplikat id');
    return row;
  }
  async listBySubject(subjectRef: string): Promise<ErasureRefusal[]> {
    return selectAll<ErasureRefusal>(this.db, 'SELECT * FROM erasure_refusals WHERE subject_ref = $1 ORDER BY created_at, id', [subjectRef]);
  }
  async listActive(nowIso: string): Promise<ErasureRefusal[]> {
    return selectAll<ErasureRefusal>(this.db, 'SELECT * FROM erasure_refusals WHERE retained_until > $1 ORDER BY retained_until, id', [nowIso]);
  }
}
