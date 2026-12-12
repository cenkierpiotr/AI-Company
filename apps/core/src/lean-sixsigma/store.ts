import type { Queryable } from '../safety/counter-store.js';
import { InMemoryTable, PgTable, type Table } from '../table-kit/table.js';
import type { Benefit, Cause, Gate, LeanProject, Measurement, Metric } from './types.js';

export interface LeanSixsigmaStore {
  projects: Table<LeanProject>;
  metrics: Table<Metric>;
  measurements: Table<Measurement>;
  causes: Table<Cause>;
  gates: Table<Gate>;
  benefits: Table<Benefit>;
}

export class InMemoryLeanSixsigmaStore implements LeanSixsigmaStore {
  readonly projects = new InMemoryTable<LeanProject>(['title']);
  readonly metrics = new InMemoryTable<Metric>(['projectId', 'name']);
  readonly measurements = new InMemoryTable<Measurement>(['metricId', 'stage', 'measuredOn']);
  readonly causes = new InMemoryTable<Cause>(['projectId', 'kind', 'cause']);
  readonly gates = new InMemoryTable<Gate>(['projectId', 'fromPhase']);
  readonly benefits = new InMemoryTable<Benefit>(['projectId', 'description']);
}

export class PgLeanSixsigmaStore implements LeanSixsigmaStore {
  readonly projects: Table<LeanProject>;
  readonly metrics: Table<Metric>;
  readonly measurements: Table<Measurement>;
  readonly causes: Table<Cause>;
  readonly gates: Table<Gate>;
  readonly benefits: Table<Benefit>;
  constructor(db: Queryable) {
    this.projects = new PgTable<LeanProject>(db, 'ls_projects', ['title']);
    this.metrics = new PgTable<Metric>(db, 'ls_metrics', ['projectId', 'name']);
    this.measurements = new PgTable<Measurement>(db, 'ls_measurements', ['metricId', 'stage', 'measuredOn']);
    this.causes = new PgTable<Cause>(db, 'ls_causes', ['projectId', 'kind', 'cause']);
    this.gates = new PgTable<Gate>(db, 'ls_gates', ['projectId', 'fromPhase']);
    this.benefits = new PgTable<Benefit>(db, 'ls_benefits', ['projectId', 'description']);
  }
}
