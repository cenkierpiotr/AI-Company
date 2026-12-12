import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import type { RiskPorts } from './ports.js';
import { RiskService } from './service.js';
import { PgRiskStore, type RiskStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne RISK_ENABLED=1 go wlacza. */
export const isRiskEnabled = (env: Env): boolean => env['RISK_ENABLED'] === '1';

export interface RiskWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  ports: RiskPorts;
  store?: RiskStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createRisk(w: RiskWiring): { service: RiskService } | undefined {
  if (!isRiskEnabled(w.env)) return undefined;
  return { service: new RiskService({ clock: w.clock, store: w.store ?? new PgRiskStore(w.db), inbox: w.inbox, audit: w.audit, ports: w.ports }) };
}
