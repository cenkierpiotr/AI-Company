import type { Queryable } from '../safety/counter-store.js';
import { InMemoryTable, PgTable, type Table } from '../table-kit/table.js';
import type { BacklogItem, Sprint, SprintRetro, SprintRetroItem } from './types.js';

export interface AgileStore {
  items: Table<BacklogItem>;
  sprints: Table<Sprint>;
  retros: Table<SprintRetro>;
  retroItems: Table<SprintRetroItem>;
}

export class InMemoryAgileStore implements AgileStore {
  readonly items = new InMemoryTable<BacklogItem>(['projectId', 'title']);
  readonly sprints = new InMemoryTable<Sprint>(['projectId', 'name']);
  readonly retros = new InMemoryTable<SprintRetro>(['sprintId']);
  readonly retroItems = new InMemoryTable<SprintRetroItem>(['retroId', 'kind', 'body']);
}

export class PgAgileStore implements AgileStore {
  readonly items: Table<BacklogItem>;
  readonly sprints: Table<Sprint>;
  readonly retros: Table<SprintRetro>;
  readonly retroItems: Table<SprintRetroItem>;
  constructor(db: Queryable) {
    this.items = new PgTable<BacklogItem>(db, 'agile_backlog_items', ['projectId', 'title']);
    this.sprints = new PgTable<Sprint>(db, 'agile_sprints', ['projectId', 'name']);
    this.retros = new PgTable<SprintRetro>(db, 'agile_retros', ['sprintId']);
    this.retroItems = new PgTable<SprintRetroItem>(db, 'agile_retro_items', ['retroId', 'kind', 'body']);
  }
}
