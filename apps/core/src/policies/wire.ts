import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { PoliciesService } from './service.js';
import { PgPoliciesStore, type PoliciesStore } from './store.js';
import type { EmployeeRoster } from './types.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne POLICIES_ENABLED=1 go wlacza. */
export const isPoliciesEnabled = (env: Env): boolean => env['POLICIES_ENABLED'] === '1';

export interface PoliciesWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: PoliciesStore;
  /** Adapter kadrowy (np. z modulu hr); bez niego lista oczekujacych potwierdzen jest pusta. */
  roster?: EmployeeRoster;
}

/** Zwraca undefined gdy modul wylaczony. */
export function wirePolicies(w: PoliciesWiring): { service: PoliciesService } | undefined {
  if (!isPoliciesEnabled(w.env)) return undefined;
  return { service: new PoliciesService({ clock: w.clock, inbox: w.inbox, audit: w.audit, store: w.store ?? new PgPoliciesStore(w.db), ...(w.roster ? { roster: w.roster } : {}) }) };
}
