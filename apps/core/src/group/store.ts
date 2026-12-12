import type { Queryable } from '../safety/counter-store.js';
import { InMemoryFlowStore, PgFlowStore, type FlowStore } from '../w53-common/approval-flow.js';
import { insertRow, selectAll, selectOne } from '../w53-common/pg-rows.js';
import type { GroupEntity, Settlement } from './types.js';

export interface GroupStore {
  settlements: FlowStore<Settlement>;
  /** Idempotentnie po kodzie spolki. */
  insertEntity(e: GroupEntity): Promise<{ entity: GroupEntity; created: boolean }>;
  getEntityByCode(code: string): Promise<GroupEntity | undefined>;
  getEntityById(id: string): Promise<GroupEntity | undefined>;
  listEntities(): Promise<GroupEntity[]>;
}

export class InMemoryGroupStore implements GroupStore {
  readonly settlements = new InMemoryFlowStore<Settlement>((a, b) => a.fromCode === b.fromCode && a.toCode === b.toCode && a.docRef === b.docRef);
  readonly entities = new Map<string, GroupEntity>();
  async insertEntity(e: GroupEntity): Promise<{ entity: GroupEntity; created: boolean }> {
    const dup = [...this.entities.values()].find((x) => x.code === e.code);
    if (dup) return { entity: dup, created: false };
    this.entities.set(e.id, e);
    return { entity: e, created: true };
  }
  async getEntityByCode(code: string): Promise<GroupEntity | undefined> {
    return [...this.entities.values()].find((x) => x.code === code);
  }
  async getEntityById(id: string): Promise<GroupEntity | undefined> {
    return this.entities.get(id);
  }
  async listEntities(): Promise<GroupEntity[]> {
    return [...this.entities.values()];
  }
}

export class PgGroupStore implements GroupStore {
  readonly settlements: FlowStore<Settlement>;
  constructor(private readonly db: Queryable) {
    this.settlements = new PgFlowStore<Settlement>(db, 'group_settlements', ['fromCode', 'toCode', 'docRef']);
  }
  async insertEntity(e: GroupEntity): Promise<{ entity: GroupEntity; created: boolean }> {
    const row = await insertRow<GroupEntity>(this.db, 'group_entities', e);
    if (row) return { entity: row, created: true };
    return { entity: (await this.getEntityByCode(e.code)) ?? e, created: false };
  }
  getEntityByCode(code: string): Promise<GroupEntity | undefined> {
    return selectOne<GroupEntity>(this.db, 'SELECT * FROM group_entities WHERE code = $1', [code]);
  }
  getEntityById(id: string): Promise<GroupEntity | undefined> {
    return selectOne<GroupEntity>(this.db, 'SELECT * FROM group_entities WHERE id = $1', [id]);
  }
  listEntities(): Promise<GroupEntity[]> {
    return selectAll<GroupEntity>(this.db, 'SELECT * FROM group_entities ORDER BY created_at, code');
  }
}
