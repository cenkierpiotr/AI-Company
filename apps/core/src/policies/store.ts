import { MemRepo, PgRepo, type Repo } from '../mgmt-kit/index.js';
import type { Queryable } from '../safety/counter-store.js';
import type { Acknowledgement, PolicyDoc, PolicyVersion } from './types.js';

export interface PoliciesStore {
  docs: Repo<PolicyDoc>;
  versions: Repo<PolicyVersion>;
  acks: Repo<Acknowledgement>;
}

export class InMemoryPoliciesStore implements PoliciesStore {
  readonly docs = new MemRepo<PolicyDoc>();
  readonly versions = new MemRepo<PolicyVersion>();
  readonly acks = new MemRepo<Acknowledgement>();
}

export class PgPoliciesStore implements PoliciesStore {
  readonly docs: Repo<PolicyDoc>;
  readonly versions: Repo<PolicyVersion>;
  readonly acks: Repo<Acknowledgement>;
  constructor(db: Queryable) {
    this.docs = new PgRepo<PolicyDoc>(db, 'pol_documents');
    this.versions = new PgRepo<PolicyVersion>(db, 'pol_versions');
    this.acks = new PgRepo<Acknowledgement>(db, 'pol_acknowledgements', ['acknowledgedOn']);
  }
}
