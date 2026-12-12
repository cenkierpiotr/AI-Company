import { createHash } from 'node:crypto';
import { ACTION_CATEGORIES, CATEGORY_LABELS_PL, type ActionCategory, type ApprovalMode } from '@acos/contracts';
import { z } from 'zod';
import { RECOMMENDABLE_FLAGS } from '../industry/types.js';
import { PERSONA_TONES, PERSONA_TOOLS } from './persona-catalog.js';

// ADR-0026: "zatrudnienie" funkcji, ktorej nie ma w systemie. Czlowiek opisuje role, agent HR (LLM przez brame, ADR-0005)
// proponuje reszte, a wynik to PROJEKT persony (draft) do akceptacji czlowieka. Kod wymusza twarde podlogi niezaleznie od LLM.

const text = (min: number, max: number) => z.string().trim().min(min).max(max);

export const CustomRoleRequestSchema = z
  .strictObject({
    roleName: text(3, 100),
    position: text(3, 100),
    duties: z.array(text(3, 300)).min(1).max(12),
    department: z.string().regex(/^[a-z]{2,24}$/).optional(),
    ownerRef: text(2, 120),
  });
export type CustomRoleRequest = z.infer<typeof CustomRoleRequestSchema>;

/** Kategorie, ktore zawsze wymagaja akceptacji czlowieka w projekcie roli (podloga nie do obejscia przez LLM ani szablon). */
export const CUSTOM_ROLE_HARD_FLOOR_CATEGORIES: readonly ActionCategory[] = ['payment', 'data_deletion', 'contract_legal', 'tax_filing', 'hr_hiring'];
/** Jedyne kategorie, w ktorych projekt moze zaproponowac luzniejszy tryb (niskie ryzyko, odwracalne). */
export const CUSTOM_ROLE_RELAXABLE_CATEGORIES: readonly ActionCategory[] = ['email_internal', 'task_ops', 'kb_housekeeping'];
/** Nazwy flag wykonawczych: nigdy nie trafiaja do wymaganych modulow projektu. */
export const FORBIDDEN_EXEC_FLAGS: readonly string[] = ['BANK_EXEC_ENABLED', 'KSEF_WRITE_ENABLED', 'VENDOR_REGISTRIES_ENABLED'];

const ToolEnum = z.enum(PERSONA_TOOLS);
const ModeEnum = z.enum(['auto', 'auto_notify', 'require_approval']);

/** Ksztalt odpowiedzi LLM (luzny: nadmiarowe klucze sa ignorowane, wartosci i tak przechodza przez finalizeProject). */
export const LlmRoleProposalSchema = z.object({
  roleCode: z.string().optional(),
  description: z.string().optional(),
  scope: z.object({ in: z.array(z.string()).optional(), out: z.array(z.string()).optional() }).optional(),
  tools: z.array(z.string()).optional(),
  requiredModules: z.array(z.string()).optional(),
  approvalPolicies: z.array(z.object({ category: z.string(), mode: z.string() })).optional(),
  supervisor: z.string().optional(),
  metrics: z.array(z.string()).optional(),
  tone: z.string().optional(),
});
export type LlmRoleProposal = z.infer<typeof LlmRoleProposalSchema>;

export const CustomRoleProjectSchema = z.strictObject({
  roleCode: z.string().regex(/^[a-z][a-z0-9_]{2,47}$/),
  title: text(3, 100),
  position: text(3, 100),
  department: z.string().regex(/^[a-z]{2,24}$/).nullable(),
  description: text(5, 600),
  duties: z.array(text(3, 300)).min(1).max(12),
  scope: z.strictObject({ in: z.array(text(2, 200)).min(1).max(10), out: z.array(text(2, 200)).min(1).max(10) }),
  /** Zasada najmniejszych uprawnien: zawsze propose_intent i request_approval, brak narzedzi poza katalogiem. */
  permissions: z.strictObject({ tools: z.array(ToolEnum).min(2).max(5), maxAutonomy: z.literal(1) }),
  /** Tylko REKOMENDACJA modulow; flag wykonawczych projekt nigdy nie wlacza. */
  requiredModules: z.array(z.enum(RECOMMENDABLE_FLAGS)).max(6),
  approvalPolicies: z.array(z.strictObject({ category: z.enum(ACTION_CATEGORIES), mode: ModeEnum })).length(ACTION_CATEGORIES.length),
  supervisorSuggestion: text(2, 120),
  metrics: z.array(text(3, 160)).min(1).max(6),
  tone: z.enum(PERSONA_TONES),
});
export type CustomRoleProject = z.infer<typeof CustomRoleProjectSchema>;

export interface CustomRoleResult {
  project: CustomRoleProject;
  source: 'llm' | 'template';
  /** Kody ostrzezen (np. llm_unavailable, floor_enforced:payment); bez tresci uzytkownika. */
  warnings: string[];
}

const PL: Record<string, string> = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };
export const slugifyRoleCode = (s: string): string => {
  const base = [...s.toLowerCase()].map((c) => PL[c] ?? c).join('').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const code = /^[a-z]/.test(base) ? base : `rola_${base}`;
  return code.slice(0, 48).replace(/_+$/g, '').padEnd(3, 'x');
};

/** Odcisk zadania (idempotencja: to samo zadanie = ten sam projekt). */
export const requestFingerprint = (r: CustomRoleRequest): string =>
  createHash('sha256').update(JSON.stringify([r.roleName, r.position, r.duties, r.department ?? '', r.ownerRef])).digest('hex');

const DEFAULT_TOOLS: (typeof PERSONA_TOOLS)[number][] = ['query_domain', 'propose_intent', 'request_approval'];

/** Domyslne polityki: wszystko require_approval (fail closed); LLM moze poluzowac tylko kategorie niskiego ryzyka. */
function buildPolicies(proposed: readonly { category: string; mode: string }[], warnings: string[]): CustomRoleProject['approvalPolicies'] {
  const byCat = new Map<string, ApprovalMode>();
  for (const p of proposed) {
    const m = ModeEnum.safeParse(p.mode);
    if (m.success) byCat.set(p.category, m.data);
  }
  return ACTION_CATEGORIES.map((category) => {
    const want = byCat.get(category);
    if (want && want !== 'require_approval') {
      if ((CUSTOM_ROLE_HARD_FLOOR_CATEGORIES as readonly string[]).includes(category)) warnings.push(`floor_enforced:${category}`);
      else if (!(CUSTOM_ROLE_RELAXABLE_CATEGORIES as readonly string[]).includes(category)) warnings.push(`relax_denied:${category}`);
      else return { category, mode: want };
    }
    return { category, mode: 'require_approval' as const };
  });
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const strs = (xs: readonly string[] | undefined, min: number, max: number, cap: number): string[] =>
  (xs ?? []).map((x) => x.trim()).filter((x) => x.length >= min).map((x) => clip(x, max)).slice(0, cap);

/** Domyslny przelozony i metryki wyprowadzane z zadania (szablon i uzupelnienie braków LLM). */
function templateParts(req: CustomRoleRequest): { scopeIn: string[]; scopeOut: string[]; metrics: string[]; supervisor: string } {
  return {
    scopeIn: req.duties.slice(0, 10).map((d) => clip(d, 200)),
    scopeOut: ['Płatności, usuwanie danych, podpisywanie umów i składanie deklaracji (wyłącznie człowiek)', 'Działania poza opisanymi obowiązkami'],
    metrics: ['Terminowość wykonania obowiązków', 'Odsetek wyników zaakceptowanych bez poprawek', 'Liczba eskalacji do człowieka'],
    supervisor: clip(req.ownerRef, 120),
  };
}

/** Wersja deterministyczna (bez LLM): szablon z minimalnymi uprawnieniami i podlogami. */
export function buildTemplateProject(req: CustomRoleRequest): CustomRoleProject {
  const t = templateParts(req);
  return CustomRoleProjectSchema.parse({
    roleCode: slugifyRoleCode(req.roleName),
    title: req.roleName,
    position: req.position,
    department: req.department ?? null,
    description: clip(`${req.position}: ${req.duties.slice(0, 3).join('; ')}`, 600),
    duties: req.duties,
    scope: { in: t.scopeIn, out: t.scopeOut },
    permissions: { tools: DEFAULT_TOOLS, maxAutonomy: 1 },
    requiredModules: [],
    approvalPolicies: buildPolicies([], []),
    supervisorSuggestion: t.supervisor,
    metrics: t.metrics,
    tone: 'neutral',
  });
}

/**
 * Laczy odpowiedz LLM z zadaniem czlowieka i WYMUSZA ograniczenia: autonomia L1, tylko narzedzia z katalogu (min. propose_intent i
 * request_approval), tylko rekomendowane flagi (nigdy wykonawcze), podlogi twarde dla platnosci/usuwania/umow/podatkow/zatrudnienia.
 * Zadanie czlowieka (nazwa, stanowisko, obowiazki, wlasciciel) ma pierwszenstwo nad LLM.
 */
export function finalizeProject(req: CustomRoleRequest, llm: LlmRoleProposal): CustomRoleResult {
  const warnings: string[] = [];
  const t = templateParts(req);
  const tools = new Set<(typeof PERSONA_TOOLS)[number]>(DEFAULT_TOOLS);
  for (const x of llm.tools ?? []) {
    const p = ToolEnum.safeParse(x);
    if (p.success && tools.size < 5) tools.add(p.data);
    else warnings.push('tool_dropped');
  }
  const modules: (typeof RECOMMENDABLE_FLAGS)[number][] = [];
  for (const m of llm.requiredModules ?? []) {
    const p = z.enum(RECOMMENDABLE_FLAGS).safeParse(m);
    if (p.success && !modules.includes(p.data) && modules.length < 6) modules.push(p.data);
    else warnings.push(FORBIDDEN_EXEC_FLAGS.includes(m) ? 'exec_flag_denied' : 'module_dropped');
  }
  const code = llm.roleCode && /^[a-z][a-z0-9_]{2,47}$/.test(llm.roleCode) ? llm.roleCode : slugifyRoleCode(req.roleName);
  const scopeIn = strs(llm.scope?.in, 2, 200, 10);
  const scopeOut = strs(llm.scope?.out, 2, 200, 10);
  const metrics = strs(llm.metrics, 3, 160, 6);
  const description = llm.description && llm.description.trim().length >= 5 ? clip(llm.description.trim(), 600) : clip(`${req.position}: ${req.duties.slice(0, 3).join('; ')}`, 600);
  const tone = (PERSONA_TONES as readonly string[]).includes(llm.tone ?? '') ? (llm.tone as (typeof PERSONA_TONES)[number]) : 'neutral';
  const project = CustomRoleProjectSchema.parse({
    roleCode: code,
    title: req.roleName,
    position: req.position,
    department: req.department ?? null,
    description,
    duties: req.duties,
    scope: { in: scopeIn.length ? scopeIn : t.scopeIn, out: scopeOut.length ? scopeOut : t.scopeOut },
    permissions: { tools: [...tools], maxAutonomy: 1 },
    requiredModules: modules,
    approvalPolicies: buildPolicies(llm.approvalPolicies ?? [], warnings),
    supervisorSuggestion: llm.supervisor && llm.supervisor.trim().length >= 2 ? clip(llm.supervisor.trim(), 120) : t.supervisor,
    metrics: metrics.length ? metrics : t.metrics,
    tone,
  });
  return { project, source: 'llm', warnings };
}

/** Tekst projektu do skanu PII odpowiedzi LLM. */
export function projectText(p: CustomRoleProject): string {
  return [p.roleCode, p.description, ...p.scope.in, ...p.scope.out, p.supervisorSuggestion, ...p.metrics].join('\n');
}

/** Etykiety PL kategorii dla UI (podglad projektu). */
export const policyLabel = (c: ActionCategory): string => CATEGORY_LABELS_PL[c];

/** Wyciaga JSON z odpowiedzi LLM (czysty JSON lub blok ```json). */
export function parseLlmJson(raw: string): LlmRoleProposal | undefined {
  const body = (raw.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1] ?? raw).trim();
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return undefined;
  try {
    const r = LlmRoleProposalSchema.safeParse(JSON.parse(body.slice(start, end + 1)));
    return r.success ? r.data : undefined;
  } catch {
    return undefined;
  }
}
