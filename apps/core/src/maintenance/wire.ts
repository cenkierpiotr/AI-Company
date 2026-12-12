import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import type { MaintenanceSchedulingPort } from './ports.js';
import { MaintenanceService } from './service.js';
import { PgMaintenanceStore, type MaintenanceStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne MAINTENANCE_ENABLED=1 go wlacza. */
export const isMaintenanceEnabled = (env: Env): boolean => env['MAINTENANCE_ENABLED'] === '1';

export interface MaintenanceWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  scheduling: MaintenanceSchedulingPort;
  store?: MaintenanceStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createMaintenance(w: MaintenanceWiring): { service: MaintenanceService } | undefined {
  if (!isMaintenanceEnabled(w.env)) return undefined;
  return { service: new MaintenanceService({ clock: w.clock, store: w.store ?? new PgMaintenanceStore(w.db), inbox: w.inbox, audit: w.audit, scheduling: w.scheduling }) };
}
