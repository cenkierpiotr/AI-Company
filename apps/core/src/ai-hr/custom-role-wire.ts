import type { AuditSink, Clock } from '@acos/contracts';
import type { PiiDetector } from '@acos/guardrails';
import type { LlmCallRequest, LlmCallResult } from '../llm/types.js';
import type { Queryable } from '../safety/counter-store.js';
import { isAiHrEnabled } from './wire.js';
import { CUSTOM_ROLE_AGENT_ID, CustomRoleService, type CustomRoleHirePort, type RoleDesignerPort } from './custom-role-service.js';
import { PgCustomRoleStore, type CustomRoleStore } from './custom-role-store.js';

type Env = Record<string, string | undefined>;

/** Domyslnie WYLACZONE (ADR-0024): wymaga AI_HR_ENABLED=1 oraz jawnego AI_HR_CUSTOM_ROLE_ENABLED=1. */
export const isCustomRoleEnabled = (env: Env): boolean => isAiHrEnabled(env) && env['AI_HR_CUSTOM_ROLE_ENABLED'] === '1';

/** Adapter na brame LLM (ADR-0005): taint internal, piiDetected=false dopiero po skanie wejscia detektorem PII (ADR-0006). */
export class GatewayRoleDesigner implements RoleDesignerPort {
  constructor(private readonly gateway: { complete(req: LlmCallRequest): Promise<LlmCallResult> }) {}
  async design(req: { system: string; user: string }): Promise<string> {
    const res = await this.gateway.complete({
      agentId: CUSTOM_ROLE_AGENT_ID,
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: req.user },
      ],
      taint: 'internal',
      piiDetected: false,
    });
    return res.text;
  }
}

export interface CustomRoleWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  audit: AuditSink;
  pii: PiiDetector;
  /** Brama LLM; brak = tryb szablonu. */
  gateway?: { complete(req: LlmCallRequest): Promise<LlmCallResult> };
  store?: CustomRoleStore;
  /** Zatrudnienie (AiHrService); brak = zatwierdzenie bez prosby w inboxie. */
  hire?: CustomRoleHirePort;
}

/** Zwraca undefined gdy funkcja wylaczona. */
export function createCustomRole(w: CustomRoleWiring): { service: CustomRoleService } | undefined {
  if (!isCustomRoleEnabled(w.env)) return undefined;
  return {
    service: new CustomRoleService({
      clock: w.clock,
      store: w.store ?? new PgCustomRoleStore(w.db),
      audit: w.audit,
      pii: w.pii,
      ...(w.hire ? { hire: w.hire } : {}),
      ...(w.gateway && w.env['AI_HR_CUSTOM_ROLE_LLM'] !== '0' ? { designer: new GatewayRoleDesigner(w.gateway) } : {}),
    }),
  };
}
