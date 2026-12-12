import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { DEFAULT_KPI_ALERT_BPS, StrategyService } from './service.js';
import { PgStrategyStore, type StrategyStore } from './store.js';
import type { KpiPort } from './types.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne STRATEGY_ENABLED=1 go wlacza. */
export const isStrategyEnabled = (env: Env): boolean => env['STRATEGY_ENABLED'] === '1';

/** STRATEGY_KPI_ALERT_BPS (1-100000); bledne wartosci = domyslne. */
export function parseKpiAlertBps(env: Env): number {
  const d = Number(env['STRATEGY_KPI_ALERT_BPS']);
  return Number.isInteger(d) && d >= 1 && d <= 100_000 ? d : DEFAULT_KPI_ALERT_BPS;
}

export interface StrategyWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  /** Port odczytu KPI (do czasu wpiecia hurtowni: FakeKpiPort). */
  kpiPort: KpiPort;
  store?: StrategyStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createStrategy(w: StrategyWiring): { service: StrategyService } | undefined {
  if (!isStrategyEnabled(w.env)) return undefined;
  return { service: new StrategyService({ clock: w.clock, store: w.store ?? new PgStrategyStore(w.db), kpiPort: w.kpiPort, inbox: w.inbox, audit: w.audit, kpiAlertBps: parseKpiAlertBps(w.env) }) };
}
