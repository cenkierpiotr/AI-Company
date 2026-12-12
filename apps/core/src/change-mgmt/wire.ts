import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { FakeChangeNoticeSink, type ChangeNoticePort } from './ports.js';
import { ChangeMgmtService } from './service.js';
import { PgChangeMgmtStore, type ChangeMgmtStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne CHANGE_MGMT_ENABLED=1 go wlacza. */
export const isChangeMgmtEnabled = (env: Env): boolean => env['CHANGE_MGMT_ENABLED'] === '1';

export interface ChangeMgmtWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  /** Port wysylki komunikatow; domyslnie fake (bez efektu zewnetrznego). */
  notices?: ChangeNoticePort;
  store?: ChangeMgmtStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createChangeMgmt(w: ChangeMgmtWiring): { service: ChangeMgmtService } | undefined {
  if (!isChangeMgmtEnabled(w.env)) return undefined;
  return { service: new ChangeMgmtService({ clock: w.clock, store: w.store ?? new PgChangeMgmtStore(w.db), notices: w.notices ?? new FakeChangeNoticeSink(), inbox: w.inbox, audit: w.audit }) };
}
