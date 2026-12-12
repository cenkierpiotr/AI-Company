import type { Clock } from '@acos/contracts';
import type { Queryable } from '../safety/counter-store.js';
import { ErasureService, isErasureRegistryEnabled } from './service.js';
import { PgErasureRefusalStore, type ErasureRefusalStore } from './store.js';

type Env = Record<string, string | undefined>;

export interface ErasureWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  /** Testy podstawiaja magazyn w pamieci. */
  store?: ErasureRefusalStore;
}

/** Zwraca undefined tylko przy jawnym opt-oucie ACOS_ERASURE_REGISTRY_ENABLED=0 (modul domyslnie wlaczony). */
export function wireErasure(w: ErasureWiring): { service: ErasureService } | undefined {
  if (!isErasureRegistryEnabled(w.env)) return undefined;
  return { service: new ErasureService(w.store ?? new PgErasureRefusalStore(w.db), w.clock) };
}
