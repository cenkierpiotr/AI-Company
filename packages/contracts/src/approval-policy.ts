import { z } from 'zod';
import {
  INTENT_INTERNAL_SEND,
  INTENT_EMAIL_DRAFT_NEW,
  INTENT_EMAIL_DRAFT_REPLY,
  INTENT_PAYMENT_PREPARE,
  INTENT_TASK_CREATE,
  INTENT_KSEF_SEND,
  INTENT_TAX_FILE,
  INTENT_PUBLICATION_PUBLISH,
  INTENT_CONTRACT_DRAFT,
  INTENT_HR_HIRE,
  INTENT_DATA_DELETE,
  INTENT_KB_TAG,
} from './subjects.js';

// Polityki akceptacji (ADR-0025): człowiek ustawia, gdzie chce akceptować akcje agentów.
// Rejestr kategorii, tryby, schematy zod (strict) i presety jako dane. Bez zależności od core.

export const APPROVAL_MODES = ['auto', 'auto_notify', 'require_approval'] as const;
export type ApprovalMode = (typeof APPROVAL_MODES)[number];

// Kolejność surowości: auto < auto_notify < require_approval.
const SEVERITY: Readonly<Record<ApprovalMode, number>> = { auto: 0, auto_notify: 1, require_approval: 2 };

export function strictestMode(...modes: readonly ApprovalMode[]): ApprovalMode {
  let best: ApprovalMode = 'auto';
  for (const m of modes) if (SEVERITY[m] > SEVERITY[best]) best = m;
  return best;
}

export const ACTION_CATEGORIES = [
  'email_internal',
  'email_external',
  'payment',
  'tax_filing',
  'publication',
  'contract_legal',
  'hr_hiring',
  'data_deletion',
  'task_ops',
  'kb_housekeeping',
] as const;
export type ActionCategory = (typeof ACTION_CATEGORIES)[number];
// Kategoria spoza rejestru: fail closed (zawsze require_approval).
export const UNCATEGORIZED = 'uncategorized' as const;
export type ResolvedCategory = ActionCategory | typeof UNCATEGORIZED;

export const CATEGORY_LABELS_PL: Readonly<Record<ActionCategory, string>> = {
  email_internal: 'Wiadomości wewnętrzne',
  email_external: 'Wiadomości do klientów, leadów i dostawców',
  payment: 'Płatności',
  tax_filing: 'Deklaracje i e-faktury (podatki)',
  publication: 'Publikacje (posty, strona WWW)',
  contract_legal: 'Umowy i pisma prawne',
  hr_hiring: 'Zatrudnienie i role agentów',
  data_deletion: 'Usuwanie danych',
  task_ops: 'Zadania i rutyna działowa',
  kb_housekeeping: 'Porządkowanie bazy wiedzy',
};

// Kategorie kwotowe (pole progu w macierzy).
export const AMOUNT_CATEGORIES: readonly ActionCategory[] = ['payment'];
// Kategorie wysokiego ryzyka: luzowanie wymaga świadomej zgody (zapis w audycie).
export const HIGH_RISK_CATEGORIES: readonly ActionCategory[] = ['payment', 'tax_filing', 'contract_legal'];

// Mapowanie typu intencji na kategorię. Intencja spoza tabeli = uncategorized.
const INTENT_CATEGORY: Readonly<Record<string, ActionCategory>> = {
  [INTENT_INTERNAL_SEND]: 'email_internal',
  [INTENT_EMAIL_DRAFT_NEW]: 'email_external',
  [INTENT_EMAIL_DRAFT_REPLY]: 'email_external',
  [INTENT_PAYMENT_PREPARE]: 'payment',
  [INTENT_TASK_CREATE]: 'task_ops',
  // Intencje domenowe rejestrowane przez moduły (przyszłe typy trafiają tu świadomie).
  [INTENT_KSEF_SEND]: 'tax_filing',
  [INTENT_TAX_FILE]: 'tax_filing',
  [INTENT_PUBLICATION_PUBLISH]: 'publication',
  [INTENT_CONTRACT_DRAFT]: 'contract_legal',
  [INTENT_HR_HIRE]: 'hr_hiring',
  [INTENT_DATA_DELETE]: 'data_deletion',
  [INTENT_KB_TAG]: 'kb_housekeeping',
};

export function categoryOfIntent(type: string): ResolvedCategory {
  return INTENT_CATEGORY[type] ?? UNCATEGORIZED;
}

export function isActionCategory(v: string): v is ActionCategory {
  return (ACTION_CATEGORIES as readonly string[]).includes(v);
}

export const POLICY_SCOPES = ['instance', 'category', 'agent', 'agent_category'] as const;
export type PolicyScopeKind = (typeof POLICY_SCOPES)[number];

export const RECIPIENT_CLASSES = ['known', 'new', 'lead'] as const;
export const TAINT_CONDITIONS = ['any', 'untrusted_only'] as const;

export const PolicyConditionSchema = z
  .strictObject({
    new_counterparty: z.boolean().optional(),
    recipient_class: z.enum(RECIPIENT_CLASSES).optional(),
    taint: z.enum(TAINT_CONDITIONS).optional(),
  });
export type PolicyCondition = z.infer<typeof PolicyConditionSchema>;

const uuid = z.string().uuid();

// Wiersz polityki wysyłany przez admina (bez pól systemowych: id, version, set_by, set_at).
export const ApprovalPolicyInputSchema = z
  .strictObject({
    scope: z.enum(POLICY_SCOPES),
    category: z.enum(ACTION_CATEGORIES).nullable().default(null),
    agent_id: uuid.nullable().default(null),
    department: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/).nullable().default(null),
    // Kwota w jednostkach podstawowych waluty księgi (grosze); reguła obowiązuje od tej kwoty.
    amount_from_minor: z.number().int().nonnegative().nullable().default(null),
    condition: PolicyConditionSchema.default({}),
    mode: z.enum(APPROVAL_MODES),
    notify_channel: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/).nullable().default(null),
    undo_window_sec: z.number().int().min(0).max(86_400).default(0),
    enabled: z.boolean().default(true),
  })
  .superRefine((p, ctx) => {
    const need = (ok: boolean, path: string, message: string): void => {
      if (!ok) ctx.addIssue({ code: 'custom', path: [path], message });
    };
    need((p.scope === 'category' || p.scope === 'agent_category') === (p.category !== null), 'category', 'category wymagana dla scope category i agent_category, zabroniona dla pozostałych');
    need((p.scope === 'agent' || p.scope === 'agent_category') === (p.agent_id !== null), 'agent_id', 'agent_id wymagany dla scope agent i agent_category, zabroniony dla pozostałych');
    need(p.amount_from_minor === null || p.category === null || (AMOUNT_CATEGORIES as readonly string[]).includes(p.category), 'amount_from_minor', 'próg kwotowy dotyczy wyłącznie kategorii kwotowych');
    need(p.mode === 'auto_notify' || p.notify_channel === null, 'notify_channel', 'kanał powiadomień tylko dla trybu auto_notify');
  });
export type ApprovalPolicyInput = z.infer<typeof ApprovalPolicyInputSchema>;

export interface ApprovalPolicy extends ApprovalPolicyInput {
  id: string;
  version: number;
  set_by: string | null;
  reason: string;
  set_at: string;
}

export const ApprovalLimitInputSchema = z.strictObject({
  agent_id: uuid.nullable().default(null),
  category: z.enum(ACTION_CATEGORIES).nullable().default(null),
  max_per_hour: z.number().int().positive().nullable().default(null),
  max_per_day: z.number().int().positive().nullable().default(null),
  // Dobowy limit kwotowy dla trybu auto (dotyczy kategorii payment).
  max_amount_per_day_minor: z.number().int().positive().nullable().default(null),
  max_recipients_per_action: z.number().int().positive().nullable().default(null),
});
export type ApprovalLimitInput = z.infer<typeof ApprovalLimitInputSchema>;

// Bezpieczniki opcjonalne (6.2): domyślnie ON poza presetem Pełna swoboda.
export const OPTIONAL_SAFEGUARDS = ['four_eyes_payments', 'webauthn_remote_approvals', 'critical_friction', 'second_admin_for_loosening'] as const;
export type OptionalSafeguard = (typeof OPTIONAL_SAFEGUARDS)[number];

export const PRESET_IDS = ['full_freedom', 'balanced', 'cautious'] as const;
export type PresetId = (typeof PRESET_IDS)[number];

export interface ApprovalPreset {
  id: PresetId;
  label_pl: string;
  description_pl: string;
  // Tryb dla każdej kategorii. data_deletion zawsze require_approval (twarda podłoga).
  modes: Readonly<Record<ActionCategory, ApprovalMode>>;
  safeguards: Readonly<Record<OptionalSafeguard, boolean>>;
}

export const APPROVAL_PRESETS: Readonly<Record<PresetId, ApprovalPreset>> = {
  full_freedom: {
    id: 'full_freedom',
    label_pl: 'Pełna swoboda',
    description_pl:
      'Agenci działają samodzielnie. Akceptacji wymagają tylko usuwanie danych (twarda podłoga) oraz płatności i deklaracje podatkowe, dopóki osobno, świadomie ich nie odblokujesz.',
    modes: {
      email_internal: 'auto',
      email_external: 'auto',
      payment: 'require_approval',
      tax_filing: 'require_approval',
      publication: 'auto',
      contract_legal: 'auto',
      hr_hiring: 'auto',
      data_deletion: 'require_approval',
      task_ops: 'auto',
      kb_housekeeping: 'auto',
    },
    safeguards: { four_eyes_payments: false, webauthn_remote_approvals: false, critical_friction: false, second_admin_for_loosening: false },
  },
  balanced: {
    id: 'balanced',
    label_pl: 'Zrównoważony',
    description_pl: 'Rutyna idzie automatem (z powiadomieniem tam, gdzie to ważne). Sprawy zewnętrzne, finansowe, prawne i kadrowe czekają na Ciebie.',
    modes: {
      email_internal: 'auto',
      email_external: 'require_approval',
      payment: 'require_approval',
      tax_filing: 'require_approval',
      publication: 'auto_notify',
      contract_legal: 'require_approval',
      hr_hiring: 'require_approval',
      data_deletion: 'require_approval',
      task_ops: 'auto',
      kb_housekeeping: 'auto',
    },
    safeguards: { four_eyes_payments: true, webauthn_remote_approvals: false, critical_friction: true, second_admin_for_loosening: false },
  },
  cautious: {
    id: 'cautious',
    label_pl: 'Ostrożny',
    description_pl: 'Każda akcja agenta czeka na Twoją zgodę (zachowanie dotychczasowe, tryb szkicu).',
    modes: {
      email_internal: 'require_approval',
      email_external: 'require_approval',
      payment: 'require_approval',
      tax_filing: 'require_approval',
      publication: 'require_approval',
      contract_legal: 'require_approval',
      hr_hiring: 'require_approval',
      data_deletion: 'require_approval',
      task_ops: 'require_approval',
      kb_housekeeping: 'require_approval',
    },
    safeguards: { four_eyes_payments: true, webauthn_remote_approvals: true, critical_friction: true, second_admin_for_loosening: true },
  },
};

export function isPresetId(v: string): v is PresetId {
  return (PRESET_IDS as readonly string[]).includes(v);
}

// Zdarzenia audytu polityk akceptacji.
export const APPROVAL_POLICY_AUDIT_ACTIONS = [
  'approval_policy.changed',
  'approval_policy.preset_applied',
  'approval_policy.consent_recorded',
  'approval_policy.limit_hit',
  'approval_policy.degraded',
  'approval_policy.restored',
  'policy.intent.auto_approved',
  'policy.intent.auto_notified',
] as const;
