import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import type { NightModeSettings } from '../settings/night-mode.js';
import { SupportService } from './service.js';
import { PgSupportStore, type SupportStore } from './store.js';
import type { ComplaintLink, TextSealer } from './types.js';

type Env = Record<string, string | undefined>;

/** Tryb domyslnie WYLACZONY: tylko jawne SUPPORT_ENABLED=1 go wlacza. */
export const isSupportEnabled = (env: Env): boolean => env['SUPPORT_ENABLED'] === '1';

export interface SupportWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  audit: AuditSink;
  inbox: InboxSink;
  /** Rejestr kanalow (email/sms muszą byc zarejestrowane). */
  channels: { has(code: string): boolean };
  night: () => NightModeSettings;
  sealer?: TextSealer;
  link?: ComplaintLink;
  /** Test: podmiana magazynu. */
  store?: SupportStore;
}

/** Zwraca undefined gdy modul wylaczony (zero zapisow, zero tras). */
export function createSupport(w: SupportWiring): { service: SupportService } | undefined {
  if (!isSupportEnabled(w.env)) return undefined;
  const service = new SupportService({
    store: w.store ?? new PgSupportStore(w.db),
    clock: w.clock,
    audit: w.audit,
    inbox: w.inbox,
    channels: w.channels,
    night: w.night,
    ...(w.sealer ? { sealer: w.sealer } : {}),
    ...(w.link ? { link: w.link } : {}),
  });
  return { service };
}
