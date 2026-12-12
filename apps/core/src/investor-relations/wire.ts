import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { IrService } from './service.js';
import { PgIrStore, type IrStore } from './store.js';
import { isFlagOn } from '../module-flags.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne INVESTOR_RELATIONS_ENABLED=1 go wlacza. */
export const isIrEnabled = (env: Env): boolean => isFlagOn(env, 'INVESTOR_RELATIONS_ENABLED', 'IR_ENABLED');

export interface IrWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: IrStore;
}

/** Zwraca undefined gdy modul wylaczony. Trasy: registerIrRoutes(app, { service: createIr(w)?.service, authenticate }). */
export function createIr(w: IrWiring): { service: IrService } | undefined {
  if (!isIrEnabled(w.env)) return undefined;
  return { service: new IrService({ clock: w.clock, store: w.store ?? new PgIrStore(w.db), inbox: w.inbox, audit: w.audit }) };
}
