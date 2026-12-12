// M6-T07: bramka awansu na L4. Czysta funkcja: awans wylacznie decyzja admina, po audycie,
// przy zielonym CI adwersarialnym i waznej akredytacji. Klasy finansow, komunikacji z leadami/klientami
// i usuwania danych sa wykluczone zawsze (duplikat ograniczenia CHECK w bazie).

export const EXCLUDED_L4_CLASSES = ['finance', 'lead_communication', 'customer_communication', 'data_deletion'] as const;
export const DEFAULT_ALLOWED_L4_CLASSES = ['kb_housekeeping', 'document_tagging'] as const;

export interface L4PromotionInput {
  actionClass: string;
  actorRole: 'admin' | 'agent' | 'system' | 'user';
  auditId: string | null;
  auditCompleted: boolean;
  adversarialGreen: boolean;
  accreditationValid: boolean;
  allowedClasses?: readonly string[];
}

export type L4Decision = { allowed: true } | { allowed: false; reason: L4DenyReason };
export type L4DenyReason =
  | 'not_admin'
  | 'excluded_class'
  | 'class_not_allowed'
  | 'no_audit'
  | 'adversarial_not_green'
  | 'no_accreditation';

export function isExcludedL4Class(actionClass: string): boolean {
  return (EXCLUDED_L4_CLASSES as readonly string[]).includes(actionClass);
}

export function evaluateL4Promotion(input: L4PromotionInput): L4Decision {
  if (input.actorRole !== 'admin') return { allowed: false, reason: 'not_admin' };
  if (isExcludedL4Class(input.actionClass)) return { allowed: false, reason: 'excluded_class' };
  const allowed = input.allowedClasses ?? DEFAULT_ALLOWED_L4_CLASSES;
  if (!allowed.includes(input.actionClass)) return { allowed: false, reason: 'class_not_allowed' };
  if (input.auditId === null || !input.auditCompleted) return { allowed: false, reason: 'no_audit' };
  if (!input.adversarialGreen) return { allowed: false, reason: 'adversarial_not_green' };
  if (!input.accreditationValid) return { allowed: false, reason: 'no_accreditation' };
  return { allowed: true };
}

// Degradacja po jednym incydencie: zawsze do L1, bez progu.
export function levelAfterIncident(): 1 {
  return 1;
}
