import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { BudgetingService, DEFAULT_VARIANCE_BPS } from './service.js';
import { PgBudgetingStore, type BudgetingStore } from './store.js';
import type { ActualsPort } from './types.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne BUDGETING_ENABLED=1 go wlacza. */
export const isBudgetingEnabled = (env: Env): boolean => env['BUDGETING_ENABLED'] === '1';

/** BUDGETING_VARIANCE_BPS (1-100000); bledne wartosci = domyslne. */
export function parseVarianceBps(env: Env): number {
  const d = Number(env['BUDGETING_VARIANCE_BPS']);
  return Number.isInteger(d) && d >= 1 && d <= 100_000 ? d : DEFAULT_VARIANCE_BPS;
}

export interface BudgetingWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  /** Port wykonania (produkcja: ksiega glowna; do czasu jej wpiecia FakeActualsPort). */
  actuals: ActualsPort;
  store?: BudgetingStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createBudgeting(w: BudgetingWiring): { service: BudgetingService } | undefined {
  if (!isBudgetingEnabled(w.env)) return undefined;
  return { service: new BudgetingService({ clock: w.clock, store: w.store ?? new PgBudgetingStore(w.db), actuals: w.actuals, inbox: w.inbox, audit: w.audit, varianceThresholdBps: parseVarianceBps(w.env) }) };
}
