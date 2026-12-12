import { createHash } from 'node:crypto';

// P1-F: polityka puli agenta serwisowego. Pula (jeden agent serwisowy `limited`) wykonuje tylko procesy z jawnej allowlisty
// i nigdy zadan agentow wysokiego ryzyka. Zadanie poza polityka zostaje `queued` na logicznym agencie (fail closed) z powodem w payloadzie i audycie.

/** Agenci, ktorych zadan pula nie wykonuje nigdy (AI Act zal. III: zatrudnienie). Env ACOS_POOL_AGENT_DENYLIST tylko DODAJE kolejne nazwy. */
export const ALWAYS_DENIED_POOL_AGENTS: readonly string[] = ['hr-recruiter'];

// Ta sama funkcja co agentIdFromName w control-plane/catalog.ts (zduplikowana, zeby uniknac cyklu importow engine <-> catalog).
function agentUuid(name: string): string {
  const h = createHash('sha1').update(`acos-agent:${name}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export interface ServicePoolPolicy {
  /** Nazwy procesow dopuszczonych do puli. */
  readonly allowedProcesses: ReadonlySet<string>;
  /** UUID logicznych agentow wylaczonych z puli. */
  readonly deniedAgentIds: ReadonlySet<string>;
}

export type PoolDenyCode = 'pool_disabled' | 'pool_denylist' | 'pool_not_allowlisted';
export type PoolDecision = { allowed: true } | { allowed: false; reason: string; code: PoolDenyCode };

function csv(v: string | undefined): string[] {
  return (v ?? '').split(',').map((s) => s.trim()).filter((s) => s.length > 0);
}

/**
 * ACOS_POOL_PROCESS_ALLOWLIST: lista nazw procesow po przecinku. Nieustawiona = `defaultProcesses` (procesy bez krokow approval z katalogu);
 * ustawiona (takze pusta) = dokladnie ta lista. ACOS_POOL_AGENT_DENYLIST: dodatkowe nazwy agentow poza pula (hr-recruiter zawsze).
 */
export function buildServicePoolPolicy(env: Record<string, string | undefined>, defaultProcesses: readonly string[]): ServicePoolPolicy {
  const raw = env['ACOS_POOL_PROCESS_ALLOWLIST'];
  const allowed = raw === undefined ? defaultProcesses : csv(raw);
  const denied = [...ALWAYS_DENIED_POOL_AGENTS, ...csv(env['ACOS_POOL_AGENT_DENYLIST'])];
  return { allowedProcesses: new Set(allowed), deniedAgentIds: new Set(denied.map(agentUuid)) };
}

/** Brak polityki = pula zamknieta (fail closed). */
export function poolDecision(policy: ServicePoolPolicy | undefined, processName: string, logicalAgentId: string): PoolDecision {
  if (!policy) return { allowed: false, reason: 'pula agenta serwisowego wylaczona (brak polityki puli)', code: 'pool_disabled' };
  if (policy.deniedAgentIds.has(logicalAgentId.toLowerCase())) {
    return { allowed: false, reason: 'agent wysokiego ryzyka wylaczony z puli serwisowej (ACOS_POOL_AGENT_DENYLIST, hr-recruiter zawsze)', code: 'pool_denylist' };
  }
  if (!policy.allowedProcesses.has(processName)) {
    return { allowed: false, reason: `proces "${processName}" poza allowlista puli (ACOS_POOL_PROCESS_ALLOWLIST)`, code: 'pool_not_allowlisted' };
  }
  return { allowed: true };
}
