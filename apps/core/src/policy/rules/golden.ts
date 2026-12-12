import { isApprovalHonored, type GoldenRule, type GoldenRulesApproval } from '@acos/contracts';

// OIC-T12: czysty ewaluator złotych reguł. Egzekwowane są wyłącznie reguły approved
// z wyzwalaczem intent pasującym do typu intencji. Brak reguł approved = zero skutku.
// Reguła approved po terminie przeglądu (reviewDueAt) nie jest już wiarygodna: blokuje decyzję.
export interface GoldenRuleHit {
  ruleId: string;
  version: number;
  severity: GoldenRule['severity'];
  maxAutonomy: number;
  owner: string;
  // Reguła po terminie przeglądu (blokada, nie eskalacja).
  overdue: boolean;
}

export interface GoldenEvalInput {
  type: string;
  autonomy: number;
  // Dzień oceny RRRR-MM-DD (z zegara instancji); brak = bez kontroli terminu przeglądu.
  today?: string;
}

export interface GoldenEvalResult {
  hits: GoldenRuleHit[];
  // Najniższy dopuszczony poziom autonomii spośród trafionych, aktualnych reguł (null gdy brak).
  autonomyCeiling: number | null;
  // Pierwsza reguła po terminie przeglądu (wg id) albo null.
  overdue: GoldenRuleHit | null;
  // Reguła, której pułap autonomii jest przekroczony (eskalacja do człowieka), albo null.
  exceeded: GoldenRuleHit | null;
}

const byId = (a: GoldenRuleHit, b: GoldenRuleHit): number => (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0);

// D-04: reguła approved jest honorowana tylko z wiarygodnym approvedBy: human:* albo ai:* z rekordem
// zatwierdzenia o zgodnym hashu treści reguły (zmiana treści bez nowego zatwierdzenia = reguła pomijana).
export function evaluateGoldenRules(rules: readonly GoldenRule[], input: GoldenEvalInput, approvals: readonly GoldenRulesApproval[] = []): GoldenEvalResult {
  const hits: GoldenRuleHit[] = [];
  for (const r of rules) {
    if (!isApprovalHonored(r, approvals)) continue;
    if (r.trigger.kind !== 'intent' || r.trigger.value !== input.type) continue;
    hits.push({
      ruleId: r.id, version: r.version, severity: r.severity, maxAutonomy: r.maxAutonomy, owner: r.owner,
      overdue: input.today !== undefined && r.reviewDueAt < input.today,
    });
  }
  hits.sort(byId);
  const current = hits.filter((h) => !h.overdue);
  const autonomyCeiling = current.length === 0 ? null : Math.min(...current.map((h) => h.maxAutonomy));
  const overdue = hits.find((h) => h.overdue) ?? null;
  const exceeded = autonomyCeiling === null || input.autonomy <= autonomyCeiling
    ? null
    : (current.find((h) => h.maxAutonomy === autonomyCeiling) ?? null);
  return { hits, autonomyCeiling, overdue, exceeded };
}
