import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { BhpService } from './service.js';
import { PgBhpStore, type BhpStore } from './store.js';
import { isFlagOn } from '../module-flags.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne BHP_ENABLED=1 go wlacza. */
export const isBhpEnabled = (env: Env): boolean => isFlagOn(env, 'BHP_ENABLED', 'BHP_ESG_ENABLED');

export interface BhpWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: BhpStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function wireBhp(w: BhpWiring): { service: BhpService } | undefined {
  if (!isBhpEnabled(w.env)) return undefined;
  return { service: new BhpService({ clock: w.clock, inbox: w.inbox, audit: w.audit, store: w.store ?? new PgBhpStore(w.db) }) };
}
