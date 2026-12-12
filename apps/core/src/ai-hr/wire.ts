import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxStore } from '../inbox/store.js';
import type { Queryable } from '../safety/counter-store.js';
import { PgAgentActivation } from '../agent-identity/activation-pg.js';
import type { AgentActivationPort } from './activation.js';
import { AiHrService, type AgentHirePort } from './service.js';
import { PgRoleDraftStore, type RoleDraftStore } from './store.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne AI_HR_ENABLED=1 go wlacza (ENV do zgloszenia integratorowi). */
export const isAiHrEnabled = (env: Env): boolean => env['AI_HR_ENABLED'] === '1';

export interface AiHrWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxStore;
  audit: AuditSink;
  hirePort: AgentHirePort;
  store?: RoleDraftStore;
  activation?: AgentActivationPort;
  /** Auto-akredytacja (ACOS_AUTO_ACCREDIT); index.ts podaje wersje Pg. */
  autoAccredit?: (draftId: string, actorId: string) => Promise<{ status: string; granted: string[] }>;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createAiHr(w: AiHrWiring): { service: AiHrService } | undefined {
  if (!isAiHrEnabled(w.env)) return undefined;
  return { service: new AiHrService({ clock: w.clock, store: w.store ?? new PgRoleDraftStore(w.db), inbox: w.inbox, approvals: w.inbox, hirePort: w.hirePort, audit: w.audit, activation: w.activation ?? new PgAgentActivation(w.db), ...(w.autoAccredit ? { autoAccredit: w.autoAccredit } : {}) }) };
}
