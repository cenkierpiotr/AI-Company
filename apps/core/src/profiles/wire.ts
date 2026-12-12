import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { FakeOrgSeedPort, type OrgSeedPort } from './seed-port.js';
import { ProfilesService } from './service.js';
import { PgProfilesStore, type ProfilesStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne PROFILES_ENABLED=1 go wlacza. */
export const isProfilesEnabled = (env: Env): boolean => env['PROFILES_ENABLED'] === '1';

export interface ProfilesWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  /** Adapter zasilania org; domyslnie fake (bez zapisu do org do czasu wpiecia prawdziwego adaptera). */
  org?: OrgSeedPort;
  store?: ProfilesStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createProfiles(w: ProfilesWiring): { service: ProfilesService } | undefined {
  if (!isProfilesEnabled(w.env)) return undefined;
  return { service: new ProfilesService({ clock: w.clock, store: w.store ?? new PgProfilesStore(w.db), org: w.org ?? new FakeOrgSeedPort(), inbox: w.inbox, audit: w.audit }) };
}
