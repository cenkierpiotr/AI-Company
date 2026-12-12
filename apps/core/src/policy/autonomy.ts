import type { HaltCheck, KillSwitchRecord } from '../safety/kill-switch.js';
import type { PolicyReader } from './store.js';

// Źródło limitu z manifestu skilla/agenta (implementacja: rejestr skilli, M1-T06).
export interface ManifestSource {
  maxAutonomy(agentId: string): Promise<number | null>;
}

export interface KillSwitchView {
  isHalted(check: HaltCheck): Promise<KillSwitchRecord | null>;
}

export type AutonomyReason = 'computed' | 'no_manifest' | 'kill_switch';
export interface AutonomyDecision {
  level: number;
  reason: AutonomyReason;
}

export interface AutonomyInput {
  manifestMax: number | null;
  instanceLevel: number;
  agentLevel: number | null;
  killSwitchEngaged: boolean;
}

function assertLevel(n: number, name: string): void {
  if (!Number.isInteger(n) || n < 1 || n > 4) throw new Error(`Poziom autonomii ${name} musi być liczbą całkowitą 1-4 (jest: ${n}).`);
}

// Czysta funkcja (ADR-0007): effective = min(manifest, instancja, agent). Brak manifestu i kill-switch = L1.
export function computeEffectiveAutonomy(input: AutonomyInput): AutonomyDecision {
  if (input.manifestMax !== null) assertLevel(input.manifestMax, 'manifestu');
  assertLevel(input.instanceLevel, 'instancji');
  if (input.agentLevel !== null) assertLevel(input.agentLevel, 'agenta');
  if (input.killSwitchEngaged) return { level: 1, reason: 'kill_switch' };
  if (input.manifestMax === null) return { level: 1, reason: 'no_manifest' };
  const level = Math.min(input.manifestMax, input.instanceLevel, input.agentLevel ?? 4);
  return { level, reason: 'computed' };
}

export interface ResolveDeps {
  manifests: ManifestSource;
  policies: PolicyReader;
  killSwitch?: KillSwitchView;
}

// Brak wiersza polityki instancji = L1 (domyślnie), brak wiersza agenta = bez dodatkowego limitu.
export async function resolveAutonomy(deps: ResolveDeps, agentId: string): Promise<AutonomyDecision> {
  const [manifestMax, instance, agent, halted] = await Promise.all([
    deps.manifests.maxAutonomy(agentId),
    deps.policies.get('instance', null),
    deps.policies.get('agent', agentId),
    deps.killSwitch ? deps.killSwitch.isHalted({ agentId }) : Promise.resolve(null),
  ]);
  return computeEffectiveAutonomy({
    manifestMax,
    instanceLevel: instance?.effectiveAutonomy ?? 1,
    agentLevel: agent?.effectiveAutonomy ?? null,
    killSwitchEngaged: halted !== null,
  });
}
