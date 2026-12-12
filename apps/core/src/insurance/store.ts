import { MemRepo, PgRepo, type Repo } from '../mgmt-kit/index.js';
import type { Queryable } from '../safety/counter-store.js';
import type { Claim, InsPolicy, Renewal } from './types.js';

export interface InsuranceStore {
  policies: Repo<InsPolicy>;
  claims: Repo<Claim>;
  renewals: Repo<Renewal>;
}

export class InMemoryInsuranceStore implements InsuranceStore {
  readonly policies = new MemRepo<InsPolicy>();
  readonly claims = new MemRepo<Claim>();
  readonly renewals = new MemRepo<Renewal>();
}

export class PgInsuranceStore implements InsuranceStore {
  readonly policies: Repo<InsPolicy>;
  readonly claims: Repo<Claim>;
  readonly renewals: Repo<Renewal>;
  constructor(db: Queryable) {
    this.policies = new PgRepo<InsPolicy>(db, 'ins_policies', ['startOn', 'endOn']);
    this.claims = new PgRepo<Claim>(db, 'ins_claims', ['occurredOn', 'resolvedOn']);
    this.renewals = new PgRepo<Renewal>(db, 'ins_renewals', ['renewalOn']);
  }
}
