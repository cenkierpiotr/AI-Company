// M6-T02: zasada czterech oczu dla platnosci execute.
// Powyzej progu (domyslnie 10 000 PLN) lub dla nowego beneficjenta: 2 zatwierdzenia od 2 ROZNYCH osob
// o uprawnionej roli, zadna z nich nie jest autorem szkicu. Ponizej progu: 1 zatwierdzenie (nie autora).

export const DEFAULT_TWO_PERSON_THRESHOLD_MINOR = 1_000_000n; // 10 000 PLN w groszach

export interface Approval {
  personId: string;
  role: string;
}

export interface FourEyesConfig {
  /** Prog (grosze), od ktorego wymagane sa 2 osoby. */
  thresholdMinor: bigint;
  /** Role uprawnione do zatwierdzania platnosci. */
  authorizedRoles: readonly string[];
}

export interface FourEyesInput {
  authorPersonId: string;
  /** Kwota tej platnosci, grosze. */
  amountMinor: bigint;
  /** Suma juz zrealizowanych/oczekujacych dzis platnosci do tego samego beneficjenta (anty-dzielenie kwoty). */
  sameBeneficiaryTodayMinor: bigint;
  newBeneficiary: boolean;
  approvals: readonly Approval[];
}

export type FourEyesVerdict =
  | { ok: true; required: 1 | 2; counted: number }
  | { ok: false; code: 'APPROVALS_MISSING' | 'SELF_APPROVAL' | 'NOT_AUTHORIZED'; required: 1 | 2; counted: number };

/** Ile zatwierdzen wymaga ta platnosc. Dzielenie kwoty na czesci nie obchodzi progu (liczy sie suma dnia). */
export function requiredApprovals(cfg: FourEyesConfig, i: Pick<FourEyesInput, 'amountMinor' | 'sameBeneficiaryTodayMinor' | 'newBeneficiary'>): 1 | 2 {
  if (i.newBeneficiary) return 2;
  return i.amountMinor + i.sameBeneficiaryTodayMinor > cfg.thresholdMinor ? 2 : 1;
}

export function evaluateFourEyes(cfg: FourEyesConfig, i: FourEyesInput): FourEyesVerdict {
  const required = requiredApprovals(cfg, i);
  // Deduplikacja po osobie: jedna osoba liczy sie raz, nawet z kilkoma rolami.
  const distinct = new Map<string, Approval>();
  for (const a of i.approvals) if (!distinct.has(a.personId)) distinct.set(a.personId, a);
  const list = [...distinct.values()];
  if (list.some((a) => a.personId === i.authorPersonId)) {
    return { ok: false, code: 'SELF_APPROVAL', required, counted: list.length };
  }
  const valid = list.filter((a) => cfg.authorizedRoles.includes(a.role));
  if (valid.length < list.length) return { ok: false, code: 'NOT_AUTHORIZED', required, counted: valid.length };
  if (valid.length < required) return { ok: false, code: 'APPROVALS_MISSING', required, counted: valid.length };
  return { ok: true, required, counted: valid.length };
}
