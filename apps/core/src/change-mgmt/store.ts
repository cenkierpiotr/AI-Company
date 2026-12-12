import type { Queryable } from '../safety/counter-store.js';
import { InMemoryTable, PgTable, type Table } from '../table-kit/table.js';
import type { AdoptionPoint, CommItem, GroupImpact, Initiative } from './types.js';

export interface ChangeMgmtStore {
  initiatives: Table<Initiative>;
  groups: Table<GroupImpact>;
  comms: Table<CommItem>;
  adoption: Table<AdoptionPoint>;
}

export class InMemoryChangeMgmtStore implements ChangeMgmtStore {
  readonly initiatives = new InMemoryTable<Initiative>(['title']);
  readonly groups = new InMemoryTable<GroupImpact>(['initiativeId', 'groupName']);
  readonly comms = new InMemoryTable<CommItem>(['initiativeId', 'groupName', 'channel', 'dueOn']);
  readonly adoption = new InMemoryTable<AdoptionPoint>(['initiativeId', 'groupName', 'measuredOn']);
}

export class PgChangeMgmtStore implements ChangeMgmtStore {
  readonly initiatives: Table<Initiative>;
  readonly groups: Table<GroupImpact>;
  readonly comms: Table<CommItem>;
  readonly adoption: Table<AdoptionPoint>;
  constructor(db: Queryable) {
    this.initiatives = new PgTable<Initiative>(db, 'cm_initiatives', ['title']);
    this.groups = new PgTable<GroupImpact>(db, 'cm_group_impacts', ['initiativeId', 'groupName']);
    this.comms = new PgTable<CommItem>(db, 'cm_comm_items', ['initiativeId', 'groupName', 'channel', 'dueOn']);
    this.adoption = new PgTable<AdoptionPoint>(db, 'cm_adoption_points', ['initiativeId', 'groupName', 'measuredOn']);
  }
}
