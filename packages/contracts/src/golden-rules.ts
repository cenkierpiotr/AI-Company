import { z } from 'zod';
import { IntentTypeSchema } from './intents.js';

// OIC-T11: katalog standardów i złotych reguł per dział (dane wersjonowane, ADR-0013).

export const DEPARTMENTS = [
  'finance', 'hr', 'sales', 'marketing', 'customer_support',
  'operations', 'it', 'compliance', 'legal', 'procurement',
] as const;
export const DepartmentSchema = z.enum(DEPARTMENTS);
export type Department = z.infer<typeof DepartmentSchema>;

// Kod trzyliterowy w id reguły dla każdego działu.
export const DEPARTMENT_CODES: Readonly<Record<Department, string>> = {
  finance: 'FIN', hr: 'HRM', sales: 'SAL', marketing: 'MKT', customer_support: 'CUS',
  operations: 'OPS', it: 'ITS', compliance: 'CMP', legal: 'LEG', procurement: 'PRC',
};

export const GOLDEN_RULE_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export const GoldenRuleSeveritySchema = z.enum(GOLDEN_RULE_SEVERITIES);
export type GoldenRuleSeverity = z.infer<typeof GoldenRuleSeveritySchema>;

// `draft_requires_legal_review`: reguła merytoryczna (prawo, podatki, dane osobowe), nie do zatwierdzenia bez specjalisty.
// Egzekwowane są wyłącznie reguły `approved`.
export const GOLDEN_RULE_STATUSES = ['draft', 'draft_requires_legal_review', 'approved', 'retired'] as const;
export const GoldenRuleStatusSchema = z.enum(GOLDEN_RULE_STATUSES);
export type GoldenRuleStatus = z.infer<typeof GoldenRuleStatusSchema>;

export const GoldenRuleControlSchema = z.strictObject({
  kind: z.enum(['automated', 'manual', 'hybrid']),
  description: z.string().min(10),
});

// Wyzwalacz: intencja (egzekwuje policy-engine), harmonogram lub zdarzenie domenowe.
export const GoldenRuleTriggerSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('intent'), value: IntentTypeSchema }),
  z.strictObject({ kind: z.literal('schedule'), value: z.enum(['daily', 'weekly', 'monthly', 'quarterly']) }),
  z.strictObject({ kind: z.literal('event'), value: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/) }),
]);
export type GoldenRuleTrigger = z.infer<typeof GoldenRuleTriggerSchema>;

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data w formacie RRRR-MM-DD.');

const ruleFields = {
  id: z.string().regex(/^GR-[A-Z]{3}-\d{3}$/, 'Id reguły ma postać GR-XXX-001.'),
  department: DepartmentSchema,
  title: z.string().min(5).max(90),
  statement: z.string().min(20),
  severity: GoldenRuleSeveritySchema,
  // Rola właściciela (np. cfo); bez właściciela reguła staje się martwym dokumentem.
  owner: z.string().regex(/^[a-z][a-z0-9_]*$/),
  control: GoldenRuleControlSchema,
  trigger: GoldenRuleTriggerSchema,
  // Maksymalny poziom autonomii agenta (1-4) przy akcji objętej regułą.
  maxAutonomy: z.number().int().min(1).max(4),
  status: GoldenRuleStatusSchema,
  regulated: z.boolean(),
  playbook: z.array(z.string().min(5)).min(2).max(8),
  reviewDueAt: IsoDate,
  version: z.number().int().min(1),
  // Wymagane, gdy status = approved: podmiot zatwierdzający (human:* albo ai:* wg rekordu zatwierdzenia, D-04) i data.
  approvedBy: z.string().regex(/^(human|ai):.+/).optional(),
  approvedAt: IsoDate.optional(),
};

export const GoldenRuleSnapshotSchema = z.strictObject({ ...ruleFields, changeNote: z.string().min(3) });
export type GoldenRuleSnapshot = z.infer<typeof GoldenRuleSnapshotSchema>;

export const GoldenRuleSchema = z
  .strictObject({ ...ruleFields, history: z.array(GoldenRuleSnapshotSchema).default([]) })
  .superRefine((r, ctx) => {
    if (r.id.slice(3, 6) !== DEPARTMENT_CODES[r.department]) {
      ctx.addIssue({ code: 'custom', path: ['id'], message: `Id ${r.id} nie pasuje do działu ${r.department}.` });
    }
    if (r.status === 'approved' && (!r.approvedBy || !r.approvedAt)) {
      ctx.addIssue({ code: 'custom', path: ['approvedBy'], message: 'Reguła zatwierdzona wymaga approvedBy (human:* albo ai:*) i approvedAt.' });
    }
    if (r.regulated && r.status === 'draft') {
      ctx.addIssue({ code: 'custom', path: ['status'], message: 'Reguła merytoryczna nie może mieć statusu draft; użyj draft_requires_legal_review.' });
    }
    const versions = r.history.map((h) => h.version);
    const ascending = versions.every((v, i) => i === 0 || v > (versions[i - 1] as number));
    if (!ascending || versions.some((v) => v >= r.version)) {
      ctx.addIssue({ code: 'custom', path: ['history'], message: 'Historia: wersje rosnące i mniejsze niż bieżąca.' });
    }
    if (r.history.some((h) => h.id !== r.id)) {
      ctx.addIssue({ code: 'custom', path: ['history'], message: 'Historia dotyczy innej reguły.' });
    }
  });
export type GoldenRule = z.infer<typeof GoldenRuleSchema>;

export const GoldenRulesCatalogSchema = z
  .strictObject({ catalogVersion: z.number().int().min(1), rules: z.array(GoldenRuleSchema).min(1) })
  .superRefine((c, ctx) => {
    const seen = new Set<string>();
    for (const r of c.rules) {
      if (seen.has(r.id)) ctx.addIssue({ code: 'custom', path: ['rules'], message: `Zduplikowane id reguły ${r.id}.` });
      seen.add(r.id);
    }
    for (const d of DEPARTMENTS) {
      if (!c.rules.some((r) => r.department === d)) {
        ctx.addIssue({ code: 'custom', path: ['rules'], message: `Dział ${d} nie ma żadnej reguły.` });
      }
    }
  });
export type GoldenRulesCatalog = z.infer<typeof GoldenRulesCatalogSchema>;

// Odtwarza stan reguły z danej wersji (bieżącej lub z historii); null gdy wersji nie ma.
export function ruleAtVersion(rule: GoldenRule, version: number): Omit<GoldenRule, 'history'> | null {
  const { history, ...current } = rule;
  if (version === rule.version) return current;
  const snap = history.find((h) => h.version === version);
  if (!snap) return null;
  const rest: Record<string, unknown> = { ...snap };
  delete rest['changeNote'];
  return rest as typeof snap extends infer S ? Omit<S & object, 'changeNote'> : never;
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, x]) => [k, sortKeys(x)]),
    );
  }
  return v;
}

// Deterministyczny eksport dla policy-engine: reguły po id, klucze alfabetycznie, bez historii.
export function exportGoldenRules(catalog: GoldenRulesCatalog): string {
  const parsed = GoldenRulesCatalogSchema.parse(catalog);
  const rules = [...parsed.rules]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((x) => {
      const r: Record<string, unknown> = { ...x };
      delete r['history'];
      return r;
    });
  return JSON.stringify(sortKeys({ catalogVersion: parsed.catalogVersion, rules }), null, 2) + '\n';
}
