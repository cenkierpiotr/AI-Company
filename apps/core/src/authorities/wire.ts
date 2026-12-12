import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { KsefSendHandler, type KsefSendDeps } from '../p2p/ksef-send.js';
import type { GusPort, ViesPort, WhitelistPort } from '../p2p/vendor-check.js';
import { AuthorityService } from './service.js';
import { PgAuthorityStore, type AuthorityStore } from './store.js';
import type { AuthorityPorts } from './types.js';

type Env = Record<string, string | undefined>;

/** Modul urzedow domyslnie WYLACZONY: tylko jawne AUTHORITIES_ENABLED=1 go wlacza. */
export const isAuthoritiesEnabled = (env: Env): boolean => env['AUTHORITIES_ENABLED'] === '1';

export interface AuthoritiesWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  /** Konektory urzedowe (produkcja: tryb draft/sandbox; testy: fake). */
  ports: AuthorityPorts;
  store?: AuthorityStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createAuthorities(w: AuthoritiesWiring): { service: AuthorityService } | undefined {
  if (!isAuthoritiesEnabled(w.env)) return undefined;
  return { service: new AuthorityService({ clock: w.clock, store: w.store ?? new PgAuthorityStore(w.db), ports: w.ports, inbox: w.inbox, audit: w.audit }) };
}

// --- Dokonczenie czesciowych: ksef-write oraz rejestry GUS/VIES/Biala Lista (kazde za wlasna flaga, domyslnie OFF) ---

/** Wysylka do KSeF: flaga KSEF_WRITE_ENABLED=1. Tryb execute dalej wymaga executeEnabled, zatwierdzenia i kill-switcha. */
export const isKsefWriteEnabled = (env: Env): boolean => env['KSEF_WRITE_ENABLED'] === '1';

export function createKsefSend(env: Env, deps: KsefSendDeps): KsefSendHandler | undefined {
  return isKsefWriteEnabled(env) ? new KsefSendHandler(deps) : undefined;
}

/** Rejestry kontrahentow: flaga VENDOR_REGISTRIES_ENABLED=1; bez niej checkVendor nie dostaje zywych portow. */
export const isVendorRegistriesEnabled = (env: Env): boolean => env['VENDOR_REGISTRIES_ENABLED'] === '1';

export interface VendorRegistryPorts {
  whitelist: WhitelistPort;
  vies: ViesPort;
  gus: GusPort;
}

export function createVendorRegistries(env: Env, ports: VendorRegistryPorts): VendorRegistryPorts | undefined {
  return isVendorRegistriesEnabled(env) ? ports : undefined;
}
