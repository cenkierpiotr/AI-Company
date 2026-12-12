import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { GroupService } from './service.js';
import { PgGroupStore, type GroupStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne GROUP_ENABLED=1 go wlacza. */
export const isGroupEnabled = (env: Env): boolean => env['GROUP_ENABLED'] === '1';

export interface GroupWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: GroupStore;
}

/** Zwraca undefined gdy modul wylaczony. Trasy: registerGroupRoutes(app, { service: createGroup(w)?.service, authenticate }). */
export function createGroup(w: GroupWiring): { service: GroupService } | undefined {
  if (!isGroupEnabled(w.env)) return undefined;
  return { service: new GroupService({ clock: w.clock, store: w.store ?? new PgGroupStore(w.db), inbox: w.inbox, audit: w.audit }) };
}
