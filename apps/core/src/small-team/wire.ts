import type { AuditSink, Clock } from '@acos/contracts';
import type { Persona } from '../ai-hr/persona-catalog.js';
import type { Queryable } from '../safety/counter-store.js';
import { loadOfficePersonas } from './office-personas.js';
import { SmallTeamService, type SmallTeamHrPort, type SmallTeamPolicyPort } from './service.js';
import { PgSmallTeamStore, type SmallTeamStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne SMALL_TEAM_ENABLED=1 go wlacza (ADR-0024, ADR-0027). */
export const isSmallTeamEnabled = (env: Env): boolean => env['SMALL_TEAM_ENABLED'] === '1';

export interface SmallTeamWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  audit: AuditSink;
  policies: SmallTeamPolicyPort;
  /** AI HR (AiHrService); brak = POST /apply niedostepny. */
  hr?: SmallTeamHrPort;
  store?: SmallTeamStore;
  personas?: readonly Persona[];
}

/** Zwraca undefined, gdy modul wylaczony, brak AI HR albo brak pliku person biura. */
export function createSmallTeam(w: SmallTeamWiring): { service: SmallTeamService } | undefined {
  if (!isSmallTeamEnabled(w.env) || !w.hr) return undefined;
  let personas: readonly Persona[];
  try {
    personas = w.personas ?? loadOfficePersonas();
  } catch {
    return undefined;
  }
  return { service: new SmallTeamService({ clock: w.clock, store: w.store ?? new PgSmallTeamStore(w.db), policies: w.policies, hr: w.hr, audit: w.audit, personas }) };
}
