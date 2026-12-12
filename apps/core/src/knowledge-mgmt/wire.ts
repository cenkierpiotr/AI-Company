import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { KmService } from './service.js';
import { PgKmStore, type KmStore } from './store.js';
import { isFlagOn } from '../module-flags.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne KNOWLEDGE_MGMT_ENABLED=1 go wlacza. */
export const isKmEnabled = (env: Env): boolean => isFlagOn(env, 'KNOWLEDGE_MGMT_ENABLED', 'KM_ENABLED');

export interface KmWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: KmStore;
}

/** Zwraca undefined gdy modul wylaczony. Trasy: registerKmRoutes(app, { service: createKm(w)?.service, authenticate }). */
export function createKm(w: KmWiring): { service: KmService } | undefined {
  if (!isKmEnabled(w.env)) return undefined;
  return { service: new KmService({ clock: w.clock, store: w.store ?? new PgKmStore(w.db), inbox: w.inbox, audit: w.audit }) };
}
