import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { PaymentExecHandler, type PaymentExecDeps } from '../p2p/payment-exec.js';
import { CollectionsService } from './service.js';
import { isFlagOn } from '../module-flags.js';
import { isBankExecFlagOn } from '../p2p/bank-exec-wire.js';
import { PgCollectionsStore, type CollectionsStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Wykonanie przelewów przez bank-exec: domyślnie WYŁĄCZONE, tylko jawne BANK_EXEC_ENABLED=1. */
/** Modul windykacji domyslnie WYLACZONY: tylko jawne COLLECTIONS_ENABLED=1 (niezalezne od BANK_EXEC_ENABLED). */
export const isCollectionsEnabled = (env: Env): boolean => isFlagOn(env, 'COLLECTIONS_ENABLED');

export const isBankExecEnabled = (env: Env): boolean => isBankExecFlagOn(env);

export interface CollectionsWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: CollectionsStore;
  newId?: () => string;
  /** Zależności handlera bank-exec (core wstrzykuje w kompozycji); bez flagi nie są używane. */
  bankExec?: PaymentExecDeps;
}

export function wireCollections(w: CollectionsWiring): { service: CollectionsService | undefined; bankExec: PaymentExecHandler | undefined } {
  const service = !isCollectionsEnabled(w.env) ? undefined : new CollectionsService({
    store: w.store ?? new PgCollectionsStore(w.db),
    inbox: w.inbox,
    audit: w.audit,
    clock: w.clock,
    newId: w.newId ?? randomUUID,
  });
  const bankExec = isBankExecEnabled(w.env) && w.bankExec ? new PaymentExecHandler(w.bankExec) : undefined;
  return { service, bankExec };
}
