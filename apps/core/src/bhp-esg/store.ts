import { MemRepo, PgRepo, type Repo } from '../mgmt-kit/index.js';
import type { Queryable } from '../safety/counter-store.js';
import type { Accident, EsgIndicator, RiskAssessment, Training } from './types.js';

export interface BhpStore {
  accidents: Repo<Accident>;
  trainings: Repo<Training>;
  risks: Repo<RiskAssessment>;
  esg: Repo<EsgIndicator>;
}

export class InMemoryBhpStore implements BhpStore {
  readonly accidents = new MemRepo<Accident>();
  readonly trainings = new MemRepo<Training>();
  readonly risks = new MemRepo<RiskAssessment>();
  readonly esg = new MemRepo<EsgIndicator>();
}

export class PgBhpStore implements BhpStore {
  readonly accidents: Repo<Accident>;
  readonly trainings: Repo<Training>;
  readonly risks: Repo<RiskAssessment>;
  readonly esg: Repo<EsgIndicator>;
  constructor(db: Queryable) {
    this.accidents = new PgRepo<Accident>(db, 'bhp_accidents', ['occurredOn', 'retentionUntil']);
    this.trainings = new PgRepo<Training>(db, 'bhp_trainings', ['completedOn', 'validUntil']);
    this.risks = new PgRepo<RiskAssessment>(db, 'bhp_risk_assessments');
    this.esg = new PgRepo<EsgIndicator>(db, 'esg_indicators');
  }
}
