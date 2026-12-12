import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import type { BankStatementPort } from './ports.js';
import { LedgerService } from './service.js';
import { PgLedgerStore, type LedgerStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne LEDGER_ENABLED=1 go wlacza. */
export const isLedgerEnabled = (env: Env): boolean => env['LEDGER_ENABLED'] === '1';

export interface LedgerWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: LedgerStore;
  /** Port wyciagow bankowych (konektor bank-* w trybie draft); bez niego import wyciagow jest niedostepny. */
  bank?: BankStatementPort;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createLedger(w: LedgerWiring): { service: LedgerService } | undefined {
  if (!isLedgerEnabled(w.env)) return undefined;
  const deps = { clock: w.clock, store: w.store ?? new PgLedgerStore(w.db), inbox: w.inbox, audit: w.audit };
  return { service: new LedgerService(w.bank ? { ...deps, bank: w.bank } : deps) };
}
