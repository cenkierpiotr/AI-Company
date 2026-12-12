import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import type { PortalReadPort } from './ports.js';
import { PortalsService } from './service.js';
import { PgPortalsStore, type PortalsStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne PORTALS_ENABLED=1 go wlacza. */
export const isPortalsEnabled = (env: Env): boolean => env['PORTALS_ENABLED'] === '1';

export interface PortalsWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  read: PortalReadPort;
  store?: PortalsStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createPortals(w: PortalsWiring): { service: PortalsService } | undefined {
  if (!isPortalsEnabled(w.env)) return undefined;
  return { service: new PortalsService({ clock: w.clock, store: w.store ?? new PgPortalsStore(w.db), inbox: w.inbox, audit: w.audit, read: w.read }) };
}
