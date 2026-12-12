import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import type { ProductionExecutionPort } from './ports.js';
import { ProductionService } from './service.js';
import { PgProductionStore, type ProductionStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne PRODUCTION_ENABLED=1 go wlacza. */
export const isProductionEnabled = (env: Env): boolean => env['PRODUCTION_ENABLED'] === '1';

export interface ProductionWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  execution: ProductionExecutionPort;
  store?: ProductionStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createProduction(w: ProductionWiring): { service: ProductionService } | undefined {
  if (!isProductionEnabled(w.env)) return undefined;
  return { service: new ProductionService({ clock: w.clock, store: w.store ?? new PgProductionStore(w.db), inbox: w.inbox, audit: w.audit, execution: w.execution }) };
}
