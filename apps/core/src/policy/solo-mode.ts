// W48 Task 4: tryb jednoosobowy w policy. Regula czterech oczu (two-person) jest niewykonalna, gdy w firmie jest jeden czlowiek.
// Zamiast niej: zatwierdzenie wlasciciela ORAZ (gdy platnosc wymaga dwoch zatwierdzen wg four-eyes) zewnetrzny drugi podpis
// aktywnego podpisujacego (ksiegowy, pelnomocnik, osoba zaufana). Agent nigdy nie jest zatwierdzajacym ani podpisujacym.
import { evaluateFourEyes, requiredApprovals, type FourEyesConfig, type FourEyesInput, type FourEyesVerdict } from './four-eyes.js';

export interface SoloApprover {
  personId: string;
  kind: 'human' | 'agent';
}

export interface SoloInput extends Omit<FourEyesInput, 'approvals'> {
  ownerPersonId: string;
  ownerApproval?: SoloApprover;
  externalSignature?: SoloApprover;
  /** Aktywni zewnetrzni podpisujacy (odnosniki osob), z rejestru profiles. */
  activeExternalSigners: ReadonlySet<string>;
}

export type SoloCode = 'OWNER_APPROVAL_MISSING' | 'APPROVER_NOT_OWNER' | 'AGENT_NOT_ALLOWED' | 'EXTERNAL_SIGNATURE_MISSING' | 'SIGNER_NOT_EXTERNAL' | 'SELF_SIGNATURE';

export type SoloVerdict = { ok: true; required: 1 | 2; externalSignatureUsed: boolean } | { ok: false; code: SoloCode; required: 1 | 2 };

export function evaluateSoloApproval(cfg: FourEyesConfig, i: SoloInput): SoloVerdict {
  const required = requiredApprovals(cfg, i);
  const o = i.ownerApproval;
  if (!o) return { ok: false, code: 'OWNER_APPROVAL_MISSING', required };
  if (o.kind !== 'human') return { ok: false, code: 'AGENT_NOT_ALLOWED', required };
  if (o.personId !== i.ownerPersonId) return { ok: false, code: 'APPROVER_NOT_OWNER', required };
  // Autor szkicu to zwykle agent; gdyby autorem byl wlasciciel, jego zatwierdzenie nie liczy sie jako druga osoba, ale tu pelni role pierwszego.
  if (required === 1) return { ok: true, required, externalSignatureUsed: false };
  const s = i.externalSignature;
  if (!s) return { ok: false, code: 'EXTERNAL_SIGNATURE_MISSING', required };
  if (s.kind !== 'human') return { ok: false, code: 'AGENT_NOT_ALLOWED', required };
  if (s.personId === i.ownerPersonId || s.personId === i.authorPersonId) return { ok: false, code: 'SELF_SIGNATURE', required };
  if (!i.activeExternalSigners.has(s.personId)) return { ok: false, code: 'SIGNER_NOT_EXTERNAL', required };
  return { ok: true, required, externalSignatureUsed: true };
}

export interface ApprovalRegimeInput extends Omit<FourEyesInput, 'approvals'> {
  soloMode: boolean;
  approvals: FourEyesInput['approvals'];
  solo?: Pick<SoloInput, 'ownerPersonId' | 'ownerApproval' | 'externalSignature' | 'activeExternalSigners'>;
}

/** Wybor rezimu: tryb jednoosobowy zastepuje regule czterech oczu; w pozostalych profilach reguła czterech oczu bez zmian. */
export function evaluatePaymentApproval(cfg: FourEyesConfig, i: ApprovalRegimeInput): { regime: 'four-eyes'; verdict: FourEyesVerdict } | { regime: 'solo'; verdict: SoloVerdict } {
  if (!i.soloMode) return { regime: 'four-eyes', verdict: evaluateFourEyes(cfg, i) };
  if (!i.solo) return { regime: 'solo', verdict: { ok: false, code: 'OWNER_APPROVAL_MISSING', required: requiredApprovals(cfg, i) } };
  return { regime: 'solo', verdict: evaluateSoloApproval(cfg, { ...i, ...i.solo }) };
}
