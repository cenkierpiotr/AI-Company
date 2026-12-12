import { strictestMode, type ApprovalMode, type ApprovalPolicy, type ResolvedCategory } from '@acos/contracts';
import { evaluateHardFloors, type FloorFacts, type HardFloor } from './hard-floors.js';

// Funkcja czysta (ADR-0025): rozstrzyga tryb akceptacji dla akcji agenta. Bez efektów ubocznych.

export interface ApprovalFacts {
  agentId: string;
  department?: string | null;
  category: ResolvedCategory;
  amountMinor?: bigint | null;
  newCounterparty?: boolean;
  recipientClass?: 'known' | 'new' | 'lead' | null;
  // Poziom skażenia treści źródłowej.
  taint?: 'trusted' | 'untrusted' | string;
}

export interface ResolveInput {
  facts: ApprovalFacts;
  // Tylko aktywne wiersze (enabled = true).
  policies: readonly ApprovalPolicy[];
  // Gdy brak jakiegokolwiek wiersza: fresh = auto, migrated = require_approval.
  fallback: ApprovalMode;
  // Fakty do podłóg (kill switch, kwarantanna, zgody, limity, incydent).
  floors: Omit<FloorFacts, 'category'>;
}

export interface ResolvedApproval {
  mode: ApprovalMode;
  // Tryb z samej polityki, przed podłogami.
  policyMode: ApprovalMode;
  ruleId: string | null;
  policyVersion: number | null;
  floors: HardFloor[];
}

const SPECIFICITY: Record<ApprovalPolicy['scope'], number> = { agent_category: 4, category: 3, agent: 2, instance: 1 };

function conditionMatches(p: ApprovalPolicy, f: ApprovalFacts): boolean {
  const c = p.condition;
  if (c.new_counterparty !== undefined && c.new_counterparty !== (f.newCounterparty ?? false)) return false;
  if (c.recipient_class !== undefined && c.recipient_class !== (f.recipientClass ?? null)) return false;
  if (c.taint === 'untrusted_only' && f.taint !== 'untrusted') return false;
  return true;
}

function matches(p: ApprovalPolicy, f: ApprovalFacts): boolean {
  if (!p.enabled) return false;
  if ((p.scope === 'agent' || p.scope === 'agent_category') && p.agent_id !== f.agentId) return false;
  if ((p.scope === 'category' || p.scope === 'agent_category') && p.category !== f.category) return false;
  if (p.department !== null && p.department !== (f.department ?? null)) return false;
  if (p.amount_from_minor !== null) {
    if (f.amountMinor === null || f.amountMinor === undefined) return false;
    if (BigInt(p.amount_from_minor) > f.amountMinor) return false;
  }
  return conditionMatches(p, f);
}

// Wybór: największa specyficzność, potem wyższy próg kwoty (nie większy niż kwota), potem warunki, potem wyższa wersja.
export function pickPolicy(policies: readonly ApprovalPolicy[], f: ApprovalFacts): ApprovalPolicy | null {
  let best: ApprovalPolicy | null = null;
  const score = (p: ApprovalPolicy): [number, number, number, number] => [
    SPECIFICITY[p.scope],
    p.amount_from_minor ?? -1,
    Object.keys(p.condition).length + (p.department !== null ? 1 : 0),
    p.version,
  ];
  for (const p of policies) {
    if (!matches(p, f)) continue;
    if (best === null) { best = p; continue; }
    const a = score(p);
    const b = score(best);
    for (let i = 0; i < a.length; i++) {
      const x = a[i] as number;
      const y = b[i] as number;
      if (x !== y) { if (x > y) best = p; break; }
    }
  }
  return best;
}

export function resolveApprovalMode(input: ResolveInput): ResolvedApproval {
  const chosen = pickPolicy(input.policies, input.facts);
  const policyMode: ApprovalMode = chosen ? chosen.mode : input.fallback;
  const floors = evaluateHardFloors({ ...input.floors, category: input.facts.category });
  // Podłoga nigdy nie jest luzowana przez politykę: wynik = najsurowszy.
  const mode = strictestMode(policyMode, ...floors.map((f) => f.mode));
  return {
    mode,
    policyMode,
    ruleId: chosen ? chosen.id : null,
    policyVersion: chosen ? chosen.version : null,
    floors,
  };
}
