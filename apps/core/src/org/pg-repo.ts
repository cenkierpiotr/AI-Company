import type { Queryable } from '../safety/counter-store.js';
import type { OrgRepo } from './routes.js';
import type { OrgPerson, PersonKind } from './tree.js';

export class PgOrgRepo implements OrgRepo {
  constructor(private readonly db: Queryable) {}

  async listPeople(): Promise<OrgPerson[]> {
    const r = await this.db.query('SELECT id, kind, manager_id FROM people');
    return r.rows.map((x) => ({
      id: String(x['id']),
      kind: x['kind'] as PersonKind,
      managerId: x['manager_id'] === null ? null : String(x['manager_id']),
    }));
  }

  async setManager(personId: string, managerId: string | null): Promise<void> {
    await this.db.query('UPDATE people SET manager_id = $2 WHERE id = $1', [personId, managerId]);
  }
}
