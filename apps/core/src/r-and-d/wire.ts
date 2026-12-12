import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { RndService } from './service.js';
import { PgRndStore, type RndStore } from './store.js';
import { isFlagOn } from '../module-flags.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne RND_ENABLED=1 go wlacza. */
export const isRndEnabled = (env: Env): boolean => isFlagOn(env, 'RND_ENABLED', 'R_AND_D_ENABLED');

export interface RndWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: RndStore;
}

/** Zwraca undefined gdy modul wylaczony. Trasy: registerRndRoutes(app, { service: createRnd(w)?.service, authenticate }). */
export function createRnd(w: RndWiring): { service: RndService } | undefined {
  if (!isRndEnabled(w.env)) return undefined;
  return { service: new RndService({ clock: w.clock, store: w.store ?? new PgRndStore(w.db), inbox: w.inbox, audit: w.audit }) };
}
