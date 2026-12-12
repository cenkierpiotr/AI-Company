import type { Queryable } from '../safety/counter-store.js';
import { InMemoryTable, PgTable, type Table } from '../table-kit/table.js';
import type { ChangeRequest, CommItem, Lesson, Retro, RetroItem, Risk, Stakeholder } from './types.js';

export interface PmoStore {
  risks: Table<Risk>;
  stakeholders: Table<Stakeholder>;
  comm: Table<CommItem>;
  changes: Table<ChangeRequest>;
  retros: Table<Retro>;
  retroItems: Table<RetroItem>;
  lessons: Table<Lesson>;
}

export class InMemoryPmoStore implements PmoStore {
  readonly risks = new InMemoryTable<Risk>(['projectId', 'title']);
  readonly stakeholders = new InMemoryTable<Stakeholder>(['projectId', 'personRef']);
  readonly comm = new InMemoryTable<CommItem>(['stakeholderId', 'topic']);
  readonly changes = new InMemoryTable<ChangeRequest>(['projectId', 'title']);
  readonly retros = new InMemoryTable<Retro>(['projectId', 'heldOn']);
  readonly retroItems = new InMemoryTable<RetroItem>(['retroId', 'kind', 'body']);
  readonly lessons = new InMemoryTable<Lesson>(['retroId', 'title']);
}

export class PgPmoStore implements PmoStore {
  readonly risks: Table<Risk>;
  readonly stakeholders: Table<Stakeholder>;
  readonly comm: Table<CommItem>;
  readonly changes: Table<ChangeRequest>;
  readonly retros: Table<Retro>;
  readonly retroItems: Table<RetroItem>;
  readonly lessons: Table<Lesson>;
  constructor(db: Queryable) {
    this.risks = new PgTable<Risk>(db, 'pmo_risks', ['projectId', 'title']);
    this.stakeholders = new PgTable<Stakeholder>(db, 'pmo_stakeholders', ['projectId', 'personRef']);
    this.comm = new PgTable<CommItem>(db, 'pmo_comm_items', ['stakeholderId', 'topic']);
    this.changes = new PgTable<ChangeRequest>(db, 'pmo_change_requests', ['projectId', 'title']);
    this.retros = new PgTable<Retro>(db, 'pmo_retros', ['projectId', 'heldOn']);
    this.retroItems = new PgTable<RetroItem>(db, 'pmo_retro_items', ['retroId', 'kind', 'body']);
    this.lessons = new PgTable<Lesson>(db, 'pmo_lessons', ['retroId', 'title']);
  }
}
