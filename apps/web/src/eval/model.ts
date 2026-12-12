// M4-T07: korekty eval (hashe i kody powodu, bez tresci) oraz bramka zmian promptow.

export const REASON_PL: Record<string, string> = {
  tone: 'ton',
  facts: 'fakty',
  compliance: 'zgodność',
  length: 'długość',
  personalization: 'personalizacja',
  other: 'inne',
};

export interface CorrectionView {
  id: string;
  entity: string;
  before_hash: string;
  after_hash: string;
  reason_code: string;
  usable_for_eval: boolean;
}

export interface PromptChangeView {
  id: string;
  prompt_id: string;
  new_hash: string;
  proposed_by: string;
  status: 'proposed' | 'active';
  regression_passed: boolean | null;
  approved_by: string | null;
}

export function reasonCounts(rows: CorrectionView[]): { reason: string; count: number }[] {
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.reason_code, (m.get(r.reason_code) ?? 0) + 1);
  return [...m.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
}

export interface GateState {
  canApprove: boolean;
  canActivate: boolean;
  blockers: string[];
}

// Odzwierciedla PromptChangeGate: aktywacja wymaga zielonej regresji i zatwierdzenia czlowieka.
export function gateState(c: PromptChangeView): GateState {
  if (c.status === 'active') return { canApprove: false, canActivate: false, blockers: [] };
  const blockers: string[] = [];
  if (c.regression_passed === null) blockers.push('Brak przebiegu regresji');
  else if (!c.regression_passed) blockers.push('Przebieg regresji nieudany');
  if (!c.approved_by) blockers.push('Brak zatwierdzenia człowieka');
  return { canApprove: !c.approved_by, canActivate: blockers.length === 0, blockers };
}
