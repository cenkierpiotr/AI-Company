import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { PrService } from './service.js';
import { PgPrStore, type PrStore } from './store.js';
import { isFlagOn } from '../module-flags.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne PR_ENABLED=1 go wlacza. */
export const isPrEnabled = (env: Env): boolean => isFlagOn(env, 'PR_ENABLED', 'PR_COMMS_ENABLED');

export interface PrWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: PrStore;
}

/** Zwraca undefined gdy modul wylaczony. Trasy: registerPrRoutes(app, { service: createPr(w)?.service, authenticate }). */
export function createPr(w: PrWiring): { service: PrService } | undefined {
  if (!isPrEnabled(w.env)) return undefined;
  return { service: new PrService({ clock: w.clock, store: w.store ?? new PgPrStore(w.db), inbox: w.inbox, audit: w.audit }) };
}
