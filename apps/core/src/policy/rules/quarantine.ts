import { intentSubject } from '@acos/contracts';

/**
 * Parametry wykonawcze: pola, które wprost sterują skutkiem (kto dostaje, ile, na jakie konto).
 * Pole oznaczone w payload.untrusted_fields nie może być takim parametrem bez zatwierdzenia człowieka.
 */
export const EXEC_PARAMS: Readonly<Record<string, readonly string[]>> = {
  [intentSubject('payment', 'prepare')]: ['amount', 'iban', 'recipient'],
  [intentSubject('email', 'draft_new')]: ['to', 'cc', 'bcc'],
  [intentSubject('email', 'draft_reply')]: ['to'],
  [intentSubject('task', 'create')]: ['assignee'],
};

export interface QuarantineRuleInput {
  type: string;
  payload: Record<string, unknown>;
}

export type QuarantineRuleResult = { ok: true } | { ok: false; fields: string[] };

function hasHumanApproval(payload: Record<string, unknown>): boolean {
  const a = payload['human_approval'];
  if (!a || typeof a !== 'object') return false;
  const { approval_id, approved_by } = a as Record<string, unknown>;
  return (
    typeof approval_id === 'string' &&
    approval_id.length > 0 &&
    typeof approved_by === 'string' &&
    /^human:/.test(approved_by)
  );
}

export function checkUntrustedExecParams(input: QuarantineRuleInput): QuarantineRuleResult {
  const untrusted = input.payload['untrusted_fields'];
  if (!Array.isArray(untrusted)) return { ok: true };
  const exec = EXEC_PARAMS[input.type] ?? [];
  const hit = exec.filter((p) => untrusted.includes(p));
  if (hit.length === 0 || hasHumanApproval(input.payload)) return { ok: true };
  return { ok: false, fields: hit };
}
