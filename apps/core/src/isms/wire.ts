import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { IsmsService } from './service.js';
import { PgIsmsStore, type IsmsStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne ISMS_ENABLED=1 go wlacza. */
export const isIsmsEnabled = (env: Env): boolean => env['ISMS_ENABLED'] === '1';

export interface IsmsWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: IsmsStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function wireIsms(w: IsmsWiring): { service: IsmsService } | undefined {
  if (!isIsmsEnabled(w.env)) return undefined;
  return { service: new IsmsService({ clock: w.clock, inbox: w.inbox, audit: w.audit, store: w.store ?? new PgIsmsStore(w.db) }) };
}
