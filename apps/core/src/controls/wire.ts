import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import type { ControlsPorts } from './ports.js';
import { ControlsService } from './service.js';
import { PgControlsStore, type ControlsStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne CONTROLS_ENABLED=1 go wlacza. */
export const isControlsEnabled = (env: Env): boolean => env['CONTROLS_ENABLED'] === '1';

export interface ControlsWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  ports: ControlsPorts;
  store?: ControlsStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createControls(w: ControlsWiring): { service: ControlsService } | undefined {
  if (!isControlsEnabled(w.env)) return undefined;
  return { service: new ControlsService({ clock: w.clock, store: w.store ?? new PgControlsStore(w.db), inbox: w.inbox, audit: w.audit, ports: w.ports }) };
}
