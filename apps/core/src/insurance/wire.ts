import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { InsuranceService } from './service.js';
import { PgInsuranceStore, type InsuranceStore } from './store.js';
import type { InsurerGateway } from './types.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne INSURANCE_ENABLED=1 go wlacza. */
export const isInsuranceEnabled = (env: Env): boolean => env['INSURANCE_ENABLED'] === '1';

export interface InsuranceWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: InsuranceStore;
  /** Adapter ubezpieczyciela; bez niego dziala fake (zgloszenia nie opuszczaja systemu). */
  gateway?: InsurerGateway;
}

/** Zwraca undefined gdy modul wylaczony. */
export function wireInsurance(w: InsuranceWiring): { service: InsuranceService } | undefined {
  if (!isInsuranceEnabled(w.env)) return undefined;
  return { service: new InsuranceService({ clock: w.clock, inbox: w.inbox, audit: w.audit, store: w.store ?? new PgInsuranceStore(w.db), ...(w.gateway ? { gateway: w.gateway } : {}) }) };
}
