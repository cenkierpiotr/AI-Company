import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import type { ProjectDirectory } from '../table-kit/table.js';
import { FakeNotify, type NotifyPort } from './ports.js';
import { AgileService } from './service.js';
import { PgAgileStore, type AgileStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne AGILE_ENABLED=1 go wlacza. */
export const isAgileEnabled = (env: Env): boolean => env['AGILE_ENABLED'] === '1';

export interface AgileWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  /** Port katalogu projektow (adapter modulu projects dostarcza integrator). */
  projects: ProjectDirectory;
  /** Port powiadomien; domyslnie fake (bez efektu zewnetrznego). */
  notify?: NotifyPort;
  store?: AgileStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createAgile(w: AgileWiring): { service: AgileService } | undefined {
  if (!isAgileEnabled(w.env)) return undefined;
  return { service: new AgileService({ clock: w.clock, store: w.store ?? new PgAgileStore(w.db), projects: w.projects, notify: w.notify ?? new FakeNotify(), inbox: w.inbox, audit: w.audit }) };
}
