import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import type { InternalAuditPorts } from './ports.js';
import { InternalAuditService } from './service.js';
import { PgInternalAuditStore, type InternalAuditStore } from './store.js';
import { isFlagOn } from '../module-flags.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne AUDIT_ENABLED=1 go wlacza. */
export const isInternalAuditEnabled = (env: Env): boolean => isFlagOn(env, 'INTERNAL_AUDIT_ENABLED', 'AUDIT_ENABLED');

export interface InternalAuditWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  ports: InternalAuditPorts;
  store?: InternalAuditStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createInternalAudit(w: InternalAuditWiring): { service: InternalAuditService } | undefined {
  if (!isInternalAuditEnabled(w.env)) return undefined;
  return { service: new InternalAuditService({ clock: w.clock, store: w.store ?? new PgInternalAuditStore(w.db), inbox: w.inbox, audit: w.audit, ports: w.ports }) };
}
