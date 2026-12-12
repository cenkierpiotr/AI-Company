import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import type { ProjectDirectory } from '../table-kit/table.js';
import { FakeInvoiceDraftSink, type InvoiceDraftPort } from './ports.js';
import { ServiceBillingService } from './service.js';
import { PgServiceBillingStore, type ServiceBillingStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne SERVICE_BILLING_ENABLED=1 go wlacza. */
export const isServiceBillingEnabled = (env: Env): boolean => env['SERVICE_BILLING_ENABLED'] === '1';

export interface ServiceBillingWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  /** Port katalogu projektow (adapter modulu projects dostarcza integrator). */
  projects: ProjectDirectory;
  /** Port przekazania szkicu faktury; domyslnie fake (bez efektu zewnetrznego, nic nie jest wystawiane). */
  invoiceDrafts?: InvoiceDraftPort;
  store?: ServiceBillingStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createServiceBilling(w: ServiceBillingWiring): { service: ServiceBillingService } | undefined {
  if (!isServiceBillingEnabled(w.env)) return undefined;
  return {
    service: new ServiceBillingService({ clock: w.clock, store: w.store ?? new PgServiceBillingStore(w.db), projects: w.projects, invoiceDrafts: w.invoiceDrafts ?? new FakeInvoiceDraftSink(), inbox: w.inbox, audit: w.audit }),
  };
}
