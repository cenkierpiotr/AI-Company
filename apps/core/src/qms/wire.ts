import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { QmsService } from './service.js';
import { PgQmsStore, type QmsStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne QMS_ENABLED=1 go wlacza. */
export const isQmsEnabled = (env: Env): boolean => env['QMS_ENABLED'] === '1';

export interface QmsWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: QmsStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function wireQms(w: QmsWiring): { service: QmsService } | undefined {
  if (!isQmsEnabled(w.env)) return undefined;
  return { service: new QmsService({ clock: w.clock, inbox: w.inbox, audit: w.audit, store: w.store ?? new PgQmsStore(w.db) }) };
}
