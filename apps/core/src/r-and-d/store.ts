import type { Queryable } from '../safety/counter-store.js';
import { InMemoryFlowStore, PgFlowStore, type FlowStore } from '../w53-common/approval-flow.js';
import { insertRow, selectAll, selectOne } from '../w53-common/pg-rows.js';
import type { PatentFiling, RdProject } from './types.js';

export interface RndStore {
  filings: FlowStore<PatentFiling>;
  /** Idempotentnie po kodzie projektu. */
  insertProject(p: RdProject): Promise<{ project: RdProject; created: boolean }>;
  getProject(id: string): Promise<RdProject | undefined>;
  listProjects(): Promise<RdProject[]>;
}

export class InMemoryRndStore implements RndStore {
  readonly filings = new InMemoryFlowStore<PatentFiling>((a, b) => a.projectId === b.projectId && a.title === b.title);
  readonly projects = new Map<string, RdProject>();
  async insertProject(p: RdProject): Promise<{ project: RdProject; created: boolean }> {
    const dup = [...this.projects.values()].find((x) => x.code === p.code);
    if (dup) return { project: dup, created: false };
    this.projects.set(p.id, p);
    return { project: p, created: true };
  }
  async getProject(id: string): Promise<RdProject | undefined> {
    return this.projects.get(id);
  }
  async listProjects(): Promise<RdProject[]> {
    return [...this.projects.values()].sort((a, b) => a.code.localeCompare(b.code));
  }
}

export class PgRndStore implements RndStore {
  readonly filings: FlowStore<PatentFiling>;
  constructor(private readonly db: Queryable) {
    this.filings = new PgFlowStore<PatentFiling>(db, 'rd_patent_filings', ['projectId', 'title']);
  }
  async insertProject(p: RdProject): Promise<{ project: RdProject; created: boolean }> {
    const row = await insertRow<RdProject>(this.db, 'rd_projects', p);
    if (row) return { project: row, created: true };
    const ex = await selectOne<RdProject>(this.db, 'SELECT * FROM rd_projects WHERE code = $1', [p.code]);
    return { project: ex ?? p, created: false };
  }
  getProject(id: string): Promise<RdProject | undefined> {
    return selectOne<RdProject>(this.db, 'SELECT * FROM rd_projects WHERE id = $1', [id]);
  }
  listProjects(): Promise<RdProject[]> {
    return selectAll<RdProject>(this.db, 'SELECT * FROM rd_projects ORDER BY code');
  }
}
