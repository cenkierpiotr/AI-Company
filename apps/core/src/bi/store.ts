import type { Queryable } from '../safety/counter-store.js';
import { InMemoryFlowStore, PgFlowStore, type FlowStore } from '../w53-common/approval-flow.js';
import { insertRow, selectAll, selectOne } from '../w53-common/pg-rows.js';
import type { BiReport, MetricDef, MetricValue } from './types.js';

export interface BiStore {
  reports: FlowStore<BiReport>;
  /** Idempotentnie po kodzie. */
  insertMetric(m: MetricDef): Promise<{ metric: MetricDef; created: boolean }>;
  getMetric(code: string): Promise<MetricDef | undefined>;
  listMetrics(): Promise<MetricDef[]>;
  /** Idempotentnie po (metricCode, period); pierwsza zapisana wartosc zostaje. */
  insertValue(v: MetricValue): Promise<{ value: MetricValue; created: boolean }>;
  listValues(code: string): Promise<MetricValue[]>;
}

export class InMemoryBiStore implements BiStore {
  readonly reports = new InMemoryFlowStore<BiReport>((a, b) => a.title === b.title);
  readonly metrics = new Map<string, MetricDef>();
  readonly values = new Map<string, MetricValue>();
  async insertMetric(m: MetricDef): Promise<{ metric: MetricDef; created: boolean }> {
    const dup = this.metrics.get(m.code);
    if (dup) return { metric: dup, created: false };
    this.metrics.set(m.code, m);
    return { metric: m, created: true };
  }
  async getMetric(code: string): Promise<MetricDef | undefined> {
    return this.metrics.get(code);
  }
  async listMetrics(): Promise<MetricDef[]> {
    return [...this.metrics.values()].sort((a, b) => a.code.localeCompare(b.code));
  }
  async insertValue(v: MetricValue): Promise<{ value: MetricValue; created: boolean }> {
    const key = `${v.metricCode}|${v.period}`;
    const dup = this.values.get(key);
    if (dup) return { value: dup, created: false };
    this.values.set(key, v);
    return { value: v, created: true };
  }
  async listValues(code: string): Promise<MetricValue[]> {
    return [...this.values.values()].filter((v) => v.metricCode === code).sort((a, b) => a.period.localeCompare(b.period));
  }
}

export class PgBiStore implements BiStore {
  readonly reports: FlowStore<BiReport>;
  constructor(private readonly db: Queryable) {
    this.reports = new PgFlowStore<BiReport>(db, 'bi_reports', ['title']);
  }
  async insertMetric(m: MetricDef): Promise<{ metric: MetricDef; created: boolean }> {
    const row = await insertRow<MetricDef>(this.db, 'bi_metrics', m);
    if (row) return { metric: row, created: true };
    const ex = await this.getMetric(m.code);
    return { metric: ex ?? m, created: false };
  }
  getMetric(code: string): Promise<MetricDef | undefined> {
    return selectOne<MetricDef>(this.db, 'SELECT * FROM bi_metrics WHERE code = $1', [code]);
  }
  listMetrics(): Promise<MetricDef[]> {
    return selectAll<MetricDef>(this.db, 'SELECT * FROM bi_metrics ORDER BY code');
  }
  async insertValue(v: MetricValue): Promise<{ value: MetricValue; created: boolean }> {
    const row = await insertRow<MetricValue>(this.db, 'bi_metric_values', v);
    if (row) return { value: row, created: true };
    const ex = await selectOne<MetricValue>(this.db, 'SELECT * FROM bi_metric_values WHERE metric_code = $1 AND period = $2', [v.metricCode, v.period]);
    return { value: ex ?? v, created: false };
  }
  listValues(code: string): Promise<MetricValue[]> {
    return selectAll<MetricValue>(this.db, 'SELECT * FROM bi_metric_values WHERE metric_code = $1 ORDER BY period', [code]);
  }
}
