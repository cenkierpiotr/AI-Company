import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { CrmService, FakeMailDraftPort, type MailDraftPort, type OfferWriter } from './service.js';
import { isFlagOn } from '../module-flags.js';
import { PgCrmStore, type CrmStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne CRM_ENABLED=1 go wlacza. */
export const isCrmEnabled = (env: Env): boolean => isFlagOn(env, 'CRM_ENABLED');

export interface CrmWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit?: AuditSink;
  /** Domyslnie port FAKE (szkice w pamieci); prawdziwa bramka email-out podlaczana osobno (tryb draft). */
  mail?: MailDraftPort;
  offerWriter?: OfferWriter;
  store?: CrmStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function wireCrm(w: CrmWiring): { service: CrmService } | undefined {
  if (!isCrmEnabled(w.env)) return undefined;
  const service = new CrmService({
    store: w.store ?? new PgCrmStore(w.db),
    clock: w.clock,
    inbox: w.inbox,
    mail: w.mail ?? new FakeMailDraftPort(),
    ...(w.audit ? { audit: w.audit } : {}),
    ...(w.offerWriter ? { offerWriter: w.offerWriter } : {}),
  });
  return { service };
}
