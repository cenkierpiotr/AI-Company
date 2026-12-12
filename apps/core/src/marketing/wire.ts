import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { FakeCampaignSendPort, MarketingService, type CampaignSendPort, type ConsentSource } from './service.js';
import { isFlagOn } from '../module-flags.js';
import { PgMarketingStore, type MarketingStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne MARKETING_ENABLED=1 go wlacza (wymaga tez CRM_ENABLED=1, zgody). */
export const isMarketingEnabled = (env: Env): boolean => isFlagOn(env, 'MARKETING_ENABLED');

export interface MarketingWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  /** Prawdziwy CrmService (zgody marketingowe), nie port zastepczy. */
  crm: ConsentSource;
  audit?: AuditSink;
  /** Domyslnie port FAKE (szkice partii w pamieci); bramka email-out podlaczana osobno (tryb draft). */
  send?: CampaignSendPort;
  store?: MarketingStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function wireMarketing(w: MarketingWiring): { service: MarketingService } | undefined {
  if (!isMarketingEnabled(w.env)) return undefined;
  const service = new MarketingService({
    store: w.store ?? new PgMarketingStore(w.db),
    crm: w.crm,
    clock: w.clock,
    inbox: w.inbox,
    send: w.send ?? new FakeCampaignSendPort(),
    ...(w.audit ? { audit: w.audit } : {}),
  });
  return { service };
}
