import { ACTION_CATEGORIES, APPROVAL_PRESETS, type ActionCategory, type ApprovalMode, type PresetId } from '@acos/contracts';
import type { DepartmentCode } from '../profiles/types.js';
import { RECOMMENDABLE_FLAGS } from '../industry/types.js';

// ADR-0027: preset "AI do wsparcia szefa" (mala obsada) i kreator "ktorego pracownika AI Ci brakuje".
// Preset tylko REKOMENDUJE: nie wlacza flag, nie zapisuje polityk akceptacji, nie tworzy agentow.
// Dane syntetyczne, bez cen i walut.

export const SMALL_TEAM_PRESET_IDS = ['boss_support'] as const;
export type SmallTeamPresetId = (typeof SMALL_TEAM_PRESET_IDS)[number];

/** Flagi, ktore preset moze rekomendowac: moduly dzialowe (bez flag wykonawczych typu BANK_EXEC, KSEF_WRITE). */
export const SMALL_TEAM_RECOMMENDABLE_FLAGS = [...RECOMMENDABLE_FLAGS, 'LEGAL_ENABLED'] as const;
export type SmallTeamFlag = (typeof SMALL_TEAM_RECOMMENDABLE_FLAGS)[number];

export const OFFICE_ROLE_CODES = ['office_assistant', 'document_clerk', 'invoice_clerk', 'reception'] as const;
export type OfficeRoleCode = (typeof OFFICE_ROLE_CODES)[number];

export interface OfficeRole {
  code: OfficeRoleCode;
  label: string;
  /** Co robi (po polsku, dla szefa). */
  duties: readonly string[];
  /** Persona z config/personas/personas-biuro.json. */
  personaRoleCode: string;
  /** Plik manifestu agenta (relatywnie do katalogu glownego repo). */
  agentManifest: string;
  departments: readonly DepartmentCode[];
  flags: readonly SmallTeamFlag[];
}

export const OFFICE_ROLES: Readonly<Record<OfficeRoleCode, OfficeRole>> = {
  office_assistant: {
    code: 'office_assistant',
    label: 'Asystent szefa',
    duties: ['porządkowanie poczty i szkice odpowiedzi', 'kalendarz i terminy', 'przypomnienia o sprawach do decyzji', 'poranny skrót dnia'],
    personaRoleCode: 'biuro_asystent_szefa',
    agentManifest: 'agents/office/office-assistant.yaml',
    departments: ['compliance'],
    flags: [],
  },
  document_clerk: {
    code: 'document_clerk',
    label: 'Sekretarz dokumentów i umów',
    duties: ['segregacja i opis dokumentów', 'szkice umów i pism', 'zestawienie umów czekających na podpis (podpis składa wyłącznie człowiek)'],
    personaRoleCode: 'biuro_sekretarz_dokumentow',
    agentManifest: 'agents/office/office-assistant.yaml',
    departments: ['legal'],
    flags: ['LEGAL_ENABLED'],
  },
  invoice_clerk: {
    code: 'invoice_clerk',
    label: 'Referent obiegu faktur',
    duties: ['rozpoznanie i opis faktur kosztowych', 'przygotowanie faktur do akceptacji', 'przypomnienia o terminach płatności (zlecenie płatności tylko za zgodą człowieka)'],
    personaRoleCode: 'biuro_referent_faktur',
    agentManifest: 'agents/office/office-assistant.yaml',
    departments: ['p2p', 'finance'],
    flags: ['LEDGER_ENABLED'],
  },
  reception: {
    code: 'reception',
    label: 'Recepcja i obsługa zgłoszeń',
    duties: ['powitanie i kwalifikacja zapytań', 'umawianie spotkań (propozycje terminów)', 'przekazywanie spraw do szefa lub asystenta'],
    personaRoleCode: 'biuro_recepcja',
    agentManifest: 'agents/office/reception.yaml',
    departments: ['support'],
    flags: ['SUPPORT_ENABLED'],
  },
};

export interface WizardQuestion {
  id: string;
  text: string;
  /** Rola, ktora odpowiedz "tak" dodaje do obsady. */
  role: OfficeRoleCode;
}

export const WIZARD_QUESTIONS: readonly WizardQuestion[] = [
  { id: 'mail_calendar', text: 'Toniesz w poczcie, terminach i przypomnieniach?', role: 'office_assistant' },
  { id: 'documents', text: 'Masz stosy dokumentów i umów, które trzeba opisać, przygotować lub dopilnować podpisu?', role: 'document_clerk' },
  { id: 'invoices', text: 'Faktury kosztowe czekają na Twoją akceptację i giną w skrzynce?', role: 'invoice_clerk' },
  { id: 'inquiries', text: 'Zapytania klientów i umawianie spotkań zabierają Ci czas?', role: 'reception' },
];

export type WizardAnswers = Readonly<Record<string, boolean>>;

/** Domyslne polityki akceptacji presetu: baza "balanced", kategorie wrazliwe zawsze require_approval. */
const ALWAYS_APPROVAL: readonly ActionCategory[] = ['payment', 'tax_filing', 'contract_legal', 'data_deletion', 'hr_hiring', 'email_external'];

export function bossSupportApprovalModes(): Record<ActionCategory, ApprovalMode> {
  const base = APPROVAL_PRESETS['balanced' satisfies PresetId].modes;
  const out = { ...base } as Record<ActionCategory, ApprovalMode>;
  for (const c of ACTION_CATEGORIES) if (ALWAYS_APPROVAL.includes(c)) out[c] = 'require_approval';
  return out;
}

export interface BossSupportPreset {
  id: SmallTeamPresetId;
  label: string;
  description: string;
  roles: readonly OfficeRoleCode[];
  recommendedFlags: Readonly<Partial<Record<SmallTeamFlag, boolean>>>;
  approvalBase: PresetId;
  approvalModes: Readonly<Record<ActionCategory, ApprovalMode>>;
  /** E-podpis zawsze wylacznie czlowiek (ADR-0014). */
  esign: 'human_only';
}

export function flagsOf(roles: readonly OfficeRoleCode[]): Partial<Record<SmallTeamFlag, boolean>> {
  const f: Partial<Record<SmallTeamFlag, boolean>> = {};
  for (const r of roles) for (const flag of OFFICE_ROLES[r].flags) f[flag] = true;
  return f;
}

export function getBossSupportPreset(): BossSupportPreset {
  return {
    id: 'boss_support',
    label: 'AI do wsparcia szefa',
    description: 'Mała obsada dla szefa bez zespołu: asystent, sekretarz dokumentów, referent faktur i recepcja. Preset tylko rekomenduje; nic nie włącza samo, a płatności, usuwanie danych i e-podpis zawsze czekają na człowieka.',
    roles: OFFICE_ROLE_CODES,
    recommendedFlags: flagsOf(OFFICE_ROLE_CODES),
    approvalBase: 'balanced',
    approvalModes: bossSupportApprovalModes(),
    esign: 'human_only',
  };
}

export interface StaffRecommendation {
  preset: SmallTeamPresetId;
  roles: OfficeRole[];
  recommendedFlags: Partial<Record<SmallTeamFlag, boolean>>;
  approvalModes: Record<ActionCategory, ApprovalMode>;
  esign: 'human_only';
  /** Odpowiedzi "tak", ktore uzasadniaja kazda role. */
  reasons: Record<string, string[]>;
  /** Pusty wynik kreatora: nic nie wymaga obsady. */
  empty: boolean;
}

export class SmallTeamError extends Error {
  constructor(readonly code: 'VALIDATION_FAILED', message: string) {
    super(message);
  }
}

/** Czysta funkcja: odpowiedzi tak/nie -> rekomendowana obsada. Nieznane pytanie lub nie-boolean = blad (fail closed). */
export function recommendStaff(answers: unknown): StaffRecommendation {
  if (answers === null || typeof answers !== 'object' || Array.isArray(answers)) throw new SmallTeamError('VALIDATION_FAILED', 'Odpowiedzi muszą być obiektem.');
  const known = new Set(WIZARD_QUESTIONS.map((q) => q.id));
  const entries = Object.entries(answers as Record<string, unknown>);
  for (const [k, v] of entries) {
    if (!known.has(k)) throw new SmallTeamError('VALIDATION_FAILED', `Nieznane pytanie: ${k}.`);
    if (typeof v !== 'boolean') throw new SmallTeamError('VALIDATION_FAILED', `Odpowiedź na ${k} musi być true lub false.`);
  }
  const reasons: Record<string, string[]> = {};
  const roles: OfficeRole[] = [];
  for (const q of WIZARD_QUESTIONS) {
    if ((answers as Record<string, boolean>)[q.id] !== true) continue;
    if (!reasons[q.role]) {
      reasons[q.role] = [];
      roles.push(OFFICE_ROLES[q.role]);
    }
    reasons[q.role]!.push(q.id);
  }
  return {
    preset: 'boss_support',
    roles,
    recommendedFlags: flagsOf(roles.map((r) => r.code)),
    approvalModes: bossSupportApprovalModes(),
    esign: 'human_only',
    reasons,
    empty: roles.length === 0,
  };
}
