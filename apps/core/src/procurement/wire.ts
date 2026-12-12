import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import type { SupplierDispatchPort, SupplierVerificationPort } from './ports.js';
import { ProcurementService } from './service.js';
import { PgProcurementStore, type ProcurementStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne PROCUREMENT_ENABLED=1 go wlacza. */
export const isProcurementEnabled = (env: Env): boolean => env['PROCUREMENT_ENABLED'] === '1';

export interface ProcurementWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  verification: SupplierVerificationPort;
  dispatch: SupplierDispatchPort;
  store?: ProcurementStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createProcurement(w: ProcurementWiring): { service: ProcurementService } | undefined {
  if (!isProcurementEnabled(w.env)) return undefined;
  return { service: new ProcurementService({ clock: w.clock, store: w.store ?? new PgProcurementStore(w.db), inbox: w.inbox, audit: w.audit, verification: w.verification, dispatch: w.dispatch }) };
}
