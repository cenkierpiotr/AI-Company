import { createError, type ActionableError, type ProcedureStep } from '@acos/contracts';

// M5-T03: walidator RACI krokow procedury Lean SOP. Wynik w formie Actionable Error (RACI_INVALID)
// z numerem kroku. Agent moze byc responsible, nigdy accountable ani wlascicielem procedury.

export interface ProcedureDirectory {
  kindOf(id: string): 'human' | 'agent' | null;
}

export type StepsResult = { ok: true; error?: undefined } | { ok: false; error: ActionableError };

type FieldError = { field: string; message: string };

function stepErrors(steps: ProcedureStep[], dir: ProcedureDirectory): FieldError[] {
  const errors: FieldError[] = [];
  if (steps.length === 0) errors.push({ field: 'steps', message: 'Procedura wymaga co najmniej jednego kroku.' });
  const seen = new Set<number>();
  steps.forEach((s, i) => {
    const pos = i + 1;
    const at = `steps[${s.no}]`;
    if (seen.has(s.no)) errors.push({ field: `steps[${pos}].no`, message: `Numer kroku ${s.no} powtorzony; kazdy krok ma unikalny numer.` });
    else if (s.no !== pos) errors.push({ field: `steps[${pos}].no`, message: `Krok na pozycji ${pos} ma numer ${s.no}; numeracja ma byc ciagla od 1.` });
    seen.add(s.no);

    const groups: Array<['responsible' | 'consulted' | 'informed', string[]]> = [
      ['responsible', s.raci.responsible],
      ['consulted', s.raci.consulted],
      ['informed', s.raci.informed],
    ];
    for (const [role, ids] of groups) {
      const ghosts = ids.filter((id) => dir.kindOf(id) === null);
      if (ghosts.length) errors.push({ field: `${at}.raci.${role}`, message: `Krok ${s.no}: nieznane osoby lub agenci w roli ${role} (${ghosts.length}).` });
    }
    const kind = dir.kindOf(s.raci.accountable);
    if (kind === null) errors.push({ field: `${at}.raci.accountable`, message: `Krok ${s.no}: nieznany accountable.` });
    else if (kind === 'agent') errors.push({ field: `${at}.raci.accountable`, message: `Krok ${s.no}: agent nie moze byc accountable; wskaz czlowieka.` });
  });
  return errors;
}

const fail = (errors: FieldError[], correlation: string): ActionableError =>
  createError({
    code: 'RACI_INVALID',
    message: `Procedura nie przechodzi walidacji RACI (${errors.length} naruszen).`,
    correlation_id: correlation,
    field_errors: errors,
  });

export function validateProcedureSteps(steps: ProcedureStep[], dir: ProcedureDirectory): StepsResult {
  const errors = stepErrors(steps, dir);
  return errors.length === 0 ? { ok: true } : { ok: false, error: fail(errors, 'procedure-steps') };
}

export interface ProcedureDraft {
  ownerPersonId: string | null;
  steps: ProcedureStep[];
  /** Opcjonalne mapowanie ISO; nigdy nie wymagane. */
  isoClauseRefs?: string[] | null;
}

/** Bramka draft -> in_review: null gdy mozna przejsc, inaczej Actionable Error. */
export function assertProcedureReviewable(p: ProcedureDraft, dir: ProcedureDirectory): ActionableError | null {
  const errors: FieldError[] = [];
  if (p.ownerPersonId === null) errors.push({ field: 'owner_person_id', message: 'Procedura bez wlasciciela nie moze trafic do przegladu.' });
  else if (dir.kindOf(p.ownerPersonId) !== 'human') errors.push({ field: 'owner_person_id', message: 'Wlascicielem procedury musi byc znany czlowiek.' });
  errors.push(...stepErrors(p.steps, dir));
  return errors.length === 0 ? null : fail(errors, 'procedure-review');
}
