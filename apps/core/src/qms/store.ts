import { MemRepo, PgRepo, type Repo } from '../mgmt-kit/index.js';
import type { Queryable } from '../safety/counter-store.js';
import type { CapaAction, Nonconformity, QmsReview } from './types.js';

export interface QmsStore {
  ncs: Repo<Nonconformity>;
  capas: Repo<CapaAction>;
  reviews: Repo<QmsReview>;
}

export class InMemoryQmsStore implements QmsStore {
  readonly ncs = new MemRepo<Nonconformity>();
  readonly capas = new MemRepo<CapaAction>();
  readonly reviews = new MemRepo<QmsReview>();
}

export class PgQmsStore implements QmsStore {
  readonly ncs: Repo<Nonconformity>;
  readonly capas: Repo<CapaAction>;
  readonly reviews: Repo<QmsReview>;
  constructor(db: Queryable) {
    this.ncs = new PgRepo<Nonconformity>(db, 'qms_nonconformities');
    this.capas = new PgRepo<CapaAction>(db, 'qms_capa_actions', ['dueOn', 'verifiedOn']);
    this.reviews = new PgRepo<QmsReview>(db, 'qms_reviews');
  }
}
