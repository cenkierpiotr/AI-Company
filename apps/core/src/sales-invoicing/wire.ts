import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import type { CrmLookup, KsefInvoicePort, ReceivablesPort } from './ports.js';
import { SalesInvoicingService } from './service.js';
import { PgSalesInvoicingStore, type SalesInvoicingStore } from './store.js';
import type { KsefMode } from './types.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne SALES_INVOICING_ENABLED=1 go wlacza. */
export const isSalesInvoicingEnabled = (env: Env): boolean => env['SALES_INVOICING_ENABLED'] === '1';

/** SALES_INVOICING_KSEF_MODE: tylko 'sandbox' wlacza wysylke do srodowiska testowego; wszystko inne (w tym 'production') = 'draft'. */
export function parseKsefMode(env: Env): KsefMode {
  return env['SALES_INVOICING_KSEF_MODE'] === 'sandbox' ? 'sandbox' : 'draft';
}

export interface SalesInvoicingWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: SalesInvoicingStore;
  /** Adapter CRM (np. na CrmService); brak = bez sprawdzenia nabywcy. */
  crm?: CrmLookup;
  /** Adapter windykacji (np. na CollectionsService.addReceivable). */
  receivables?: ReceivablesPort;
  /** Konektor ksef-write w trybie sandbox; uzywany tylko przy SALES_INVOICING_KSEF_MODE=sandbox. */
  ksef?: KsefInvoicePort;
  newId?: () => string;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createSalesInvoicing(w: SalesInvoicingWiring): { service: SalesInvoicingService } | undefined {
  if (!isSalesInvoicingEnabled(w.env)) return undefined;
  return {
    service: new SalesInvoicingService({
      clock: w.clock,
      store: w.store ?? new PgSalesInvoicingStore(w.db),
      inbox: w.inbox,
      audit: w.audit,
      ksefMode: parseKsefMode(w.env),
      ...(w.crm ? { crm: w.crm } : {}),
      ...(w.receivables ? { receivables: w.receivables } : {}),
      ...(w.ksef ? { ksef: w.ksef } : {}),
      ...(w.newId ? { newId: w.newId } : {}),
    }),
  };
}
