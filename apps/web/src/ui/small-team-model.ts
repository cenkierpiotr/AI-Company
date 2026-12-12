import { ACTION_CATEGORIES, CATEGORY_LABELS_PL, type ActionCategory } from '@acos/contracts';

// Modele widoków dla ekranów "Kogo Ci brakuje" (ADR-0027) i "Zatrudnij własną rolę" (ADR-0026). Czyste funkcje, bez DOM.

export interface WizardQuestionVm {
  id: string;
  text: string;
}
export interface RecommendedRoleVm {
  code: string;
  label: string;
  duties: string[];
}
export interface RecommendationVm {
  empty: boolean;
  roles: RecommendedRoleVm[];
}

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

export function normalizeQuestions(raw: unknown): WizardQuestionVm[] {
  return arr(rec(raw)['questions']).flatMap((q) => {
    const r = rec(q);
    return typeof r['id'] === 'string' && typeof r['text'] === 'string' ? [{ id: r['id'], text: r['text'] }] : [];
  });
}

export function normalizeRecommendation(raw: unknown): RecommendationVm {
  const r = rec(rec(raw)['recommendation']);
  const roles = arr(r['roles']).flatMap((x) => {
    const o = rec(x);
    return typeof o['code'] === 'string' && typeof o['label'] === 'string' ? [{ code: o['code'], label: o['label'], duties: arr(o['duties']).filter((d): d is string => typeof d === 'string') }] : [];
  });
  return { empty: roles.length === 0, roles };
}

/** Odpowiedzi tak/nie dla wszystkich pytań (brak odpowiedzi = nie). */
export const buildAnswers = (questions: readonly WizardQuestionVm[], yes: ReadonlySet<string>): Record<string, boolean> => Object.fromEntries(questions.map((q) => [q.id, yes.has(q.id)]));

export interface CustomRoleFormValues {
  roleName: string;
  position: string;
  duties: string;
  ownerRef: string;
}

/** Walidacja formularza zgodna z limitami API (nazwa i stanowisko 3-100, obowiązki 1-12 linii po 3-300, przełożony 2-120). */
export function validateRoleForm(v: CustomRoleFormValues): { ok: true; body: { roleName: string; position: string; duties: string[]; ownerRef: string } } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const roleName = v.roleName.trim();
  const position = v.position.trim();
  const ownerRef = v.ownerRef.trim();
  const duties = v.duties.split('\n').map((d) => d.trim()).filter(Boolean);
  if (roleName.length < 3 || roleName.length > 100) errors.push('Nazwa roli: od 3 do 100 znaków.');
  if (position.length < 3 || position.length > 100) errors.push('Stanowisko: od 3 do 100 znaków.');
  if (duties.length < 1 || duties.length > 12) errors.push('Obowiązki: od 1 do 12 linii (każda w osobnym wierszu).');
  else if (duties.some((d) => d.length < 3 || d.length > 300)) errors.push('Każdy obowiązek: od 3 do 300 znaków.');
  if (ownerRef.length < 2 || ownerRef.length > 120) errors.push('Przełożony (stanowisko, nie imię): od 2 do 120 znaków.');
  return errors.length ? { ok: false, errors } : { ok: true, body: { roleName, position, duties, ownerRef } };
}

const MODE_PL: Record<string, string> = { auto: 'robi sam', auto_notify: 'robi sam i powiadamia', require_approval: 'czeka na Twoją zgodę' };

export interface RoleDraftPreviewVm {
  id: string;
  status: 'draft' | 'approved' | 'rejected';
  source: 'llm' | 'template';
  title: string;
  description: string;
  duties: string[];
  scopeIn: string[];
  scopeOut: string[];
  tools: string[];
  modules: string[];
  policies: { label: string; mode: string }[];
}

export function normalizeRoleDraft(raw: unknown): RoleDraftPreviewVm | undefined {
  const d = rec(rec(raw)['draft']);
  const p = rec(d['project']);
  if (typeof d['id'] !== 'string' || typeof p['title'] !== 'string') return undefined;
  const strs = (v: unknown): string[] => arr(v).filter((x): x is string => typeof x === 'string');
  const scope = rec(p['scope']);
  const policies = arr(p['approvalPolicies']).flatMap((x) => {
    const o = rec(x);
    const c = o['category'];
    return typeof c === 'string' && (ACTION_CATEGORIES as readonly string[]).includes(c) ? [{ label: CATEGORY_LABELS_PL[c as ActionCategory], mode: MODE_PL[String(o['mode'])] ?? String(o['mode']) }] : [];
  });
  return {
    id: d['id'],
    status: (['draft', 'approved', 'rejected'].includes(String(d['status'])) ? d['status'] : 'draft') as RoleDraftPreviewVm['status'],
    source: d['source'] === 'llm' ? 'llm' : 'template',
    title: p['title'],
    description: typeof p['description'] === 'string' ? p['description'] : '',
    duties: strs(p['duties']),
    scopeIn: strs(scope['in']),
    scopeOut: strs(scope['out']),
    tools: strs(rec(p['permissions'])['tools']),
    modules: strs(p['requiredModules']),
    policies,
  };
}
