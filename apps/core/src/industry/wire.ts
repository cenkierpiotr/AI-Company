import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { ProfilesService } from '../profiles/service.js';
import type { DepartmentCode } from '../profiles/types.js';
import type { Queryable } from '../safety/counter-store.js';
import { loadPacks } from './pack-loader.js';
import { FakeIndustryHostPort, IndustryService, type IndustryHostPort } from './service.js';
import { PgIndustryStore, type IndustryStore } from './store.js';
import type { IndustryId, IndustryMode, IndustryPack } from './types.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne INDUSTRY_ENABLED=1 go wlacza. */
export const isIndustryEnabled = (env: Env): boolean => env['INDUSTRY_ENABLED'] === '1';

/** Tryb draft (ADR-0023) domyslny; live tylko przy jawnym INDUSTRY_MODE=live. */
export const industryMode = (env: Env): IndustryMode => (env['INDUSTRY_MODE'] === 'live' ? 'live' : 'draft');

export interface IndustryWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  /** Modul profiles (gdy wlaczony) jako zrodlo stanu i wykonawca wlaczania dzialow; bez niego fake. */
  profiles?: Pick<ProfilesService, 'getState' | 'setDepartment'>;
  host?: IndustryHostPort;
  store?: IndustryStore;
  packs?: Readonly<Record<IndustryId, IndustryPack>>;
}

/** Adapter profiles -> port branzy. */
export function profilesHostPort(p: Pick<ProfilesService, 'getState' | 'setDepartment'>): IndustryHostPort {
  return {
    async profile() {
      return (await p.getState()).profile?.profile;
    },
    async enabledDepartments() {
      return (await p.getState()).departments.filter((r) => r.enabled || r.core).map((r) => r.code as DepartmentCode);
    },
    async enableDepartment(code, actor) {
      await p.setDepartment(code, true, actor);
    },
  };
}

/** Zwraca undefined gdy modul wylaczony. */
export function createIndustry(w: IndustryWiring): { service: IndustryService } | undefined {
  if (!isIndustryEnabled(w.env)) return undefined;
  const host = w.host ?? (w.profiles ? profilesHostPort(w.profiles) : new FakeIndustryHostPort());
  return {
    service: new IndustryService({ clock: w.clock, store: w.store ?? new PgIndustryStore(w.db), packs: w.packs ?? loadPacks(), host, inbox: w.inbox, audit: w.audit, mode: industryMode(w.env) }),
  };
}
