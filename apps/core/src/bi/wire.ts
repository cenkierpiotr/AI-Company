import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { BiService } from './service.js';
import { PgBiStore, type BiStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne BI_ENABLED=1 go wlacza. */
export const isBiEnabled = (env: Env): boolean => env['BI_ENABLED'] === '1';

export interface BiWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: BiStore;
}

/** Zwraca undefined gdy modul wylaczony. Trasy: registerBiRoutes(app, { service: createBi(w)?.service, authenticate }). */
export function createBi(w: BiWiring): { service: BiService } | undefined {
  if (!isBiEnabled(w.env)) return undefined;
  return { service: new BiService({ clock: w.clock, store: w.store ?? new PgBiStore(w.db), inbox: w.inbox, audit: w.audit }) };
}
