import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { FakeKb, type KbPort } from './ports.js';
import { LeanSixsigmaService } from './service.js';
import { PgLeanSixsigmaStore, type LeanSixsigmaStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne LEAN_SIXSIGMA_ENABLED=1 go wlacza. */
export const isLeanSixsigmaEnabled = (env: Env): boolean => env['LEAN_SIXSIGMA_ENABLED'] === '1';

export interface LeanSixsigmaWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  /** Port kb; domyslnie fake (publikacja wynikow bez efektu zewnetrznego). */
  kb?: KbPort;
  store?: LeanSixsigmaStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createLeanSixsigma(w: LeanSixsigmaWiring): { service: LeanSixsigmaService } | undefined {
  if (!isLeanSixsigmaEnabled(w.env)) return undefined;
  return { service: new LeanSixsigmaService({ clock: w.clock, store: w.store ?? new PgLeanSixsigmaStore(w.db), kb: w.kb ?? new FakeKb(), inbox: w.inbox, audit: w.audit }) };
}
