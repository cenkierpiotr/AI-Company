import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import type { ProjectDirectory } from '../table-kit/table.js';
import { FakeKb, type KbPort } from './ports.js';
import { PmoService } from './service.js';
import { PgPmoStore, type PmoStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne PMO_ENABLED=1 go wlacza. */
export const isPmoEnabled = (env: Env): boolean => env['PMO_ENABLED'] === '1';

export interface PmoWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  /** Port katalogu projektow (adapter modulu projects dostarcza integrator). */
  projects: ProjectDirectory;
  /** Port kb; domyslnie fake (publikacja lekcji bez efektu zewnetrznego). */
  kb?: KbPort;
  store?: PmoStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createPmo(w: PmoWiring): { service: PmoService } | undefined {
  if (!isPmoEnabled(w.env)) return undefined;
  return { service: new PmoService({ clock: w.clock, store: w.store ?? new PgPmoStore(w.db), projects: w.projects, kb: w.kb ?? new FakeKb(), inbox: w.inbox, audit: w.audit }) };
}
