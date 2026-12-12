import { z } from 'zod';
import { sha256Hex } from './sha256.js';
import { GoldenRuleSchema, type GoldenRule } from './golden-rules.js';

// D-04: rekord zatwierdzenia zestawu złotych reguł przez model AI (decyzja właściciela z 02.12.2026,
// zamiast prawnika). Zatwierdzenie jest związane hashem treści reguł: zmiana reguły bez nowego rekordu
// jest wykrywana, a policy-engine przestaje honorować taką regułę (fail closed).

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data w formacie RRRR-MM-DD.');
const Sha = z.string().regex(/^[0-9a-f]{64}$/);

export const GoldenRulesApprovalSchema = z.strictObject({
  approver: z.string().regex(/^[a-z][a-z0-9.-]+$/),
  approverKind: z.literal('ai'),
  approvedAt: IsoDate,
  catalogVersion: z.number().int().min(1),
  rulesHash: Sha,
  ruleHashes: z.record(z.string().regex(/^GR-[A-Z]{3}-\d{3}$/), Sha),
  scope: z.strictObject({
    departments: z.array(z.string()).min(1),
    ruleIds: z.array(z.string()).min(1),
    artifacts: z.array(z.string()).min(1),
  }),
  basis: z.array(z.string().min(10)).min(1),
  disclaimer: z.string().min(40),
  reviewCadence: z.literal('quarterly'),
  nextReviewDue: IsoDate,
});
export type GoldenRulesApproval = z.infer<typeof GoldenRulesApprovalSchema>;

// Treść wiążąca reguły: bez historii, statusu i pól zatwierdzenia (te są skutkiem, nie treścią), bez terminu przeglądu.
export function canonicalRuleContent(rule: GoldenRule): string {
  const r: Record<string, unknown> = { ...GoldenRuleSchema.parse(rule) };
  for (const k of ['history', 'status', 'approvedBy', 'approvedAt', 'reviewDueAt']) delete r[k];
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => [k, sort(x)]));
    }
    return v;
  };
  return JSON.stringify(sort(r));
}

export function ruleContentHash(rule: GoldenRule): string {
  return sha256Hex(canonicalRuleContent(rule));
}

export function rulesSetHash(rules: readonly GoldenRule[]): string {
  const lines = rules.map((r) => `${r.id}:${ruleContentHash(r)}`).sort();
  return sha256Hex(lines.join('\n'));
}

export function buildGoldenRulesApproval(
  rules: readonly GoldenRule[],
  meta: Pick<GoldenRulesApproval, 'approver' | 'approvedAt' | 'catalogVersion' | 'basis' | 'disclaimer' | 'nextReviewDue' | 'scope'>,
): GoldenRulesApproval {
  const ruleHashes: Record<string, string> = {};
  for (const r of [...rules].sort((a, b) => (a.id < b.id ? -1 : 1))) ruleHashes[r.id] = ruleContentHash(r);
  return GoldenRulesApprovalSchema.parse({ ...meta, approverKind: 'ai', reviewCadence: 'quarterly', rulesHash: rulesSetHash(rules), ruleHashes });
}

export interface ApprovalVerification { ok: boolean; issues: string[] }

// Sprawdza, czy rekord nadal opisuje dokładnie ten zestaw reguł (hash zestawu i hashe pojedynczych reguł).
export function verifyGoldenRulesApproval(rules: readonly GoldenRule[], approval: GoldenRulesApproval): ApprovalVerification {
  const issues: string[] = [];
  const claimed = approval.scope.ruleIds;
  for (const r of rules) {
    if (!claimed.includes(r.id)) issues.push(`Reguła ${r.id} nie jest w zakresie zatwierdzenia.`);
    else if (approval.ruleHashes[r.id] !== ruleContentHash(r)) issues.push(`Treść reguły ${r.id} zmieniona po zatwierdzeniu.`);
  }
  for (const id of claimed) if (!rules.some((r) => r.id === id)) issues.push(`Reguła ${id} z zakresu zatwierdzenia nie występuje w katalogu.`);
  if (approval.rulesHash !== rulesSetHash(rules)) issues.push('Hash zestawu reguł różni się od zatwierdzonego.');
  return { ok: issues.length === 0, issues };
}

// Czy zatwierdzenie `approvedBy` reguły jest wiarygodne: human:* zawsze (decyzja człowieka przez golden-change),
// ai:* tylko gdy istnieje rekord tego podmiotu z zgodnym hashem tej reguły.
export function isApprovalHonored(rule: GoldenRule, approvals: readonly GoldenRulesApproval[]): boolean {
  if (rule.status !== 'approved' || !rule.approvedBy) return false;
  if (rule.approvedBy.startsWith('human:')) return true;
  if (!rule.approvedBy.startsWith('ai:')) return false;
  const who = rule.approvedBy.slice(3);
  const h = ruleContentHash(rule);
  return approvals.some((a) => a.approver === who && a.ruleHashes[rule.id] === h);
}
