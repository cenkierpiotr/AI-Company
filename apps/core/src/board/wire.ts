import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { BoardService } from './service.js';
import { PgBoardStore, type BoardStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne BOARD_ENABLED=1 go wlacza. */
export const isBoardEnabled = (env: Env): boolean => env['BOARD_ENABLED'] === '1';

export interface BoardWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: BoardStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createBoard(w: BoardWiring): { service: BoardService } | undefined {
  if (!isBoardEnabled(w.env)) return undefined;
  return { service: new BoardService({ clock: w.clock, store: w.store ?? new PgBoardStore(w.db), inbox: w.inbox, audit: w.audit }) };
}
