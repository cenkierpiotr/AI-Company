import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { ItsmService } from './service.js';
import { PgItsmStore, type ItsmStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne ITSM_ENABLED=1 go wlacza. */
export const isItsmEnabled = (env: Env): boolean => env['ITSM_ENABLED'] === '1';

export interface ItsmWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: ItsmStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function wireItsm(w: ItsmWiring): { service: ItsmService } | undefined {
  if (!isItsmEnabled(w.env)) return undefined;
  return { service: new ItsmService({ clock: w.clock, inbox: w.inbox, audit: w.audit, store: w.store ?? new PgItsmStore(w.db) }) };
}
