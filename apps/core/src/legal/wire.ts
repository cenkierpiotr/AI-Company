import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { FakeSignPort, LegalService, type SignPort } from './service.js';
import { isFlagOn } from '../module-flags.js';
import { PgLegalStore, type LegalStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne LEGAL_ENABLED=1 go wlacza. */
export const isLegalEnabled = (env: Env): boolean => isFlagOn(env, 'LEGAL_ENABLED');

export interface LegalWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: LegalStore;
  newId?: () => string;
  /** Port podpisu; domyślnie atrapa (bez podpisu zewnętrznego). Prawdziwy podpis to DocumentSigner (ADR-0014) wpinany w kompozycji. */
  signer?: SignPort;
}

/** Zwraca undefined gdy modul wylaczony. */
export function wireLegal(w: LegalWiring): { service: LegalService } | undefined {
  if (!isLegalEnabled(w.env)) return undefined;
  return {
    service: new LegalService({
      store: w.store ?? new PgLegalStore(w.db),
      inbox: w.inbox,
      audit: w.audit,
      clock: w.clock,
      newId: w.newId ?? randomUUID,
      signer: w.signer ?? new FakeSignPort(),
    }),
  };
}
