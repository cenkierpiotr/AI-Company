import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { ProjectsDirectoryAdapter } from './directory.js';
import { PgProjectsStore } from './pg-store.js';
import { FakeInvoicingPort, FakeLedgerPort, type InvoicingPort, type LedgerPort } from './ports.js';
import { ProjectsService } from './service.js';
import type { ProjectDirectory } from '../table-kit/table.js';
import type { ProjectsStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne PROJECTS_ENABLED=1 go wlacza. */
export const isProjectsEnabled = (env: Env): boolean => env['PROJECTS_ENABLED'] === '1';

export interface ProjectsWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: ProjectsStore;
  /** Port ksiegi (ledger); domyslnie adapter fake, dopoki ledger nie jest wpiety. */
  ledger?: LedgerPort;
  /** Port fakturowania (tylko szkice); domyslnie adapter fake. */
  invoicing?: InvoicingPort;
}

/** Adapter katalogu dla pmo/agile: PROJECTS_DIRECTORY=real i PROJECTS_ENABLED=1; domyslnie fake. */
export const isRealDirectoryEnabled = (env: Env): boolean => isProjectsEnabled(env) && env['PROJECTS_DIRECTORY'] === 'real';

export function createProjectDirectory(projects: { service: ProjectsService } | undefined, env: Env, fallback: ProjectDirectory): ProjectDirectory {
  return projects && isRealDirectoryEnabled(env) ? new ProjectsDirectoryAdapter(projects.service) : fallback;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createProjects(w: ProjectsWiring): { service: ProjectsService } | undefined {
  if (!isProjectsEnabled(w.env)) return undefined;
  return {
    service: new ProjectsService({
      clock: w.clock,
      store: w.store ?? new PgProjectsStore(w.db),
      inbox: w.inbox,
      audit: w.audit,
      ledger: w.ledger ?? new FakeLedgerPort(),
      invoicing: w.invoicing ?? new FakeInvoicingPort(),
    }),
  };
}
