import { MemRepo, PgRepo, type Repo } from '../mgmt-kit/index.js';
import type { Queryable } from '../safety/counter-store.js';
import type { Change, Ticket } from './types.js';

export interface ItsmStore {
  tickets: Repo<Ticket>;
  changes: Repo<Change>;
}

export class InMemoryItsmStore implements ItsmStore {
  readonly tickets = new MemRepo<Ticket>();
  readonly changes = new MemRepo<Change>();
}

export class PgItsmStore implements ItsmStore {
  readonly tickets: Repo<Ticket>;
  readonly changes: Repo<Change>;
  constructor(db: Queryable) {
    this.tickets = new PgRepo<Ticket>(db, 'itsm_tickets', ['openedOn']);
    this.changes = new PgRepo<Change>(db, 'itsm_changes');
  }
}
