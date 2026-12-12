import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { FacilitiesService } from './service.js';
import { PgFacilitiesStore, type FacilitiesStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne FACILITIES_ENABLED=1 go wlacza. */
export const isFacilitiesEnabled = (env: Env): boolean => env['FACILITIES_ENABLED'] === '1';

export interface FacilitiesWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: FacilitiesStore;
}

/** Zwraca undefined gdy modul wylaczony. Trasy: registerFacilitiesRoutes(app, { service: createFacilities(w)?.service, authenticate }). */
export function createFacilities(w: FacilitiesWiring): { service: FacilitiesService } | undefined {
  if (!isFacilitiesEnabled(w.env)) return undefined;
  return { service: new FacilitiesService({ clock: w.clock, store: w.store ?? new PgFacilitiesStore(w.db), inbox: w.inbox, audit: w.audit }) };
}
