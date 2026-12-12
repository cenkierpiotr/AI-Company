import { MemRepo, PgRepo, type Repo } from '../mgmt-kit/index.js';
import type { Queryable } from '../safety/counter-store.js';
import type { Asset, ContinuityPlan, PlanTest, SoaDeclaration, SoaEntry } from './types.js';

export interface IsmsStore {
  assets: Repo<Asset>;
  declarations: Repo<SoaDeclaration>;
  entries: Repo<SoaEntry>;
  plans: Repo<ContinuityPlan>;
  tests: Repo<PlanTest>;
}

export class InMemoryIsmsStore implements IsmsStore {
  readonly assets = new MemRepo<Asset>();
  readonly declarations = new MemRepo<SoaDeclaration>();
  readonly entries = new MemRepo<SoaEntry>();
  readonly plans = new MemRepo<ContinuityPlan>();
  readonly tests = new MemRepo<PlanTest>();
}

export class PgIsmsStore implements IsmsStore {
  readonly assets: Repo<Asset>;
  readonly declarations: Repo<SoaDeclaration>;
  readonly entries: Repo<SoaEntry>;
  readonly plans: Repo<ContinuityPlan>;
  readonly tests: Repo<PlanTest>;
  constructor(db: Queryable) {
    this.assets = new PgRepo<Asset>(db, 'isms_assets');
    this.declarations = new PgRepo<SoaDeclaration>(db, 'isms_soa_declarations');
    this.entries = new PgRepo<SoaEntry>(db, 'isms_soa_entries');
    this.plans = new PgRepo<ContinuityPlan>(db, 'isms_continuity_plans');
    this.tests = new PgRepo<PlanTest>(db, 'isms_plan_tests', ['plannedOn', 'executedOn']);
  }
}
