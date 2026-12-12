import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { DEFAULT_RETENTION_DAYS, HrService } from './service.js';
import { PgHrStore, type HrStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne HR_ENABLED=1 go wlacza. */
export const isHrEnabled = (env: Env): boolean => env['HR_ENABLED'] === '1';

/** HR_RETENTION_DAYS (1-730); bledne wartosci = domyslne. */
export function parseHrRetentionDays(env: Env): number {
  const d = Number(env['HR_RETENTION_DAYS']);
  return Number.isInteger(d) && d >= 1 && d <= 730 ? d : DEFAULT_RETENTION_DAYS;
}

export interface HrWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  store?: HrStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createHr(w: HrWiring): { service: HrService } | undefined {
  if (!isHrEnabled(w.env)) return undefined;
  return { service: new HrService({ clock: w.clock, store: w.store ?? new PgHrStore(w.db), inbox: w.inbox, audit: w.audit, retentionDays: parseHrRetentionDays(w.env) }) };
}
