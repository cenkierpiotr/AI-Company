import type { AuditSink, Clock } from '@acos/contracts';
import type { CarrierPort } from '@acos/connector-carrier';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { LogisticsService } from './service.js';
import { PgLogisticsStore, type LogisticsStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Tryb domyslnie WYLACZONY: tylko jawne LOGISTICS_ENABLED=1 go wlacza. */
export const isLogisticsEnabled = (env: Env): boolean => env['LOGISTICS_ENABLED'] === '1';

export interface LogisticsWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  audit: AuditSink;
  inbox: InboxSink;
  carrier: CarrierPort;
  /** Test: podmiana magazynu. */
  store?: LogisticsStore;
}

/** Zwraca undefined gdy modul wylaczony (zero zapisow, zero tras). */
export function createLogistics(w: LogisticsWiring): { service: LogisticsService } | undefined {
  if (!isLogisticsEnabled(w.env)) return undefined;
  return { service: new LogisticsService({ store: w.store ?? new PgLogisticsStore(w.db), clock: w.clock, audit: w.audit, inbox: w.inbox, carrier: w.carrier }) };
}
