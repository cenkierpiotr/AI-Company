import { createError, type ActionableError } from '@acos/contracts';

// M5-T02: kroki obiegu dokumentu z macierzy RACI. Dokladnie jeden krok Accountable i jest on ostatni.
// Zatwierdza wylacznie czlowiek (people.kind = 'human') z rola wymagana w kroku; agent nigdy.

export interface WorkflowStepSpec {
  stepNo: number;
  requiredRole: string;
  isAccountable: boolean;
}

export type StepStatus = 'pending' | 'approved' | 'rejected';

export interface WorkflowStep extends WorkflowStepSpec {
  status: StepStatus;
  decidedByPersonId: string | null;
  decidedAt: Date | null;
  comment: string | null;
}

export interface Decider {
  personId: string;
  kind: 'human' | 'agent';
  isActive: boolean;
  role: string;
}

type Ok = { ok: true; error?: undefined };
type Err = { ok: false; error: ActionableError };

const fe = (field: string, message: string) => ({ field, message });

export function validateWorkflowSpec(spec: WorkflowStepSpec[]): Ok | Err {
  const errors: Array<{ field: string; message: string }> = [];
  if (spec.length === 0) errors.push(fe('steps', 'Obieg wymaga co najmniej jednego kroku.'));
  spec.forEach((s, i) => {
    if (s.stepNo !== i + 1) errors.push(fe(`steps[${i + 1}].stepNo`, `Krok na pozycji ${i + 1} ma numer ${s.stepNo}; numeracja ma byc ciagla od 1.`));
    if (!/^[A-Za-z0-9_.-]{1,60}$/.test(s.requiredRole)) errors.push(fe(`steps[${i + 1}].requiredRole`, 'Niepoprawna rola.'));
  });
  const acc = spec.filter((s) => s.isAccountable);
  if (spec.length > 0) {
    if (acc.length !== 1) errors.push(fe('steps', `Wymagany dokladnie jeden krok Accountable, jest ${acc.length}.`));
    else if (acc[0]!.stepNo !== spec[spec.length - 1]!.stepNo) errors.push(fe('steps', 'Accountable zatwierdza ostatni krok obiegu.'));
  }
  if (errors.length === 0) return { ok: true };
  return {
    ok: false,
    error: createError({
      code: 'RACI_INVALID',
      message: `Obieg dokumentu nie przechodzi walidacji RACI (${errors.length} naruszen).`,
      correlation_id: 'document-workflow',
      field_errors: errors,
    }),
  };
}

export function initialSteps(spec: WorkflowStepSpec[]): WorkflowStep[] {
  return spec.map((s) => ({ ...s, status: 'pending', decidedByPersonId: null, decidedAt: null, comment: null }));
}

/** Biezacy krok do decyzji: pierwszy oczekujacy; null gdy obieg zakonczony. */
export function currentStep(steps: WorkflowStep[]): WorkflowStep | null {
  return [...steps].sort((a, b) => a.stepNo - b.stepNo).find((s) => s.status === 'pending') ?? null;
}

export type Decision = 'approve' | 'reject';

export interface DecideOk {
  ok: true;
  step: WorkflowStep;
  /** approved: wszystkie kroki zatwierdzone; rejected: dokument wraca do draft; open: czeka kolejny krok. */
  outcome: 'approved' | 'rejected' | 'open';
}

export function decideStep(
  steps: WorkflowStep[], stepNo: number, who: Decider, decision: Decision, at: Date, comment: string | null, correlation: string,
): DecideOk | Err {
  const fail = (code: 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND', message: string): Err => ({
    ok: false,
    error: createError({ code, message, correlation_id: correlation, field_errors: [fe('stepNo', message)] }),
  });
  if (who.kind !== 'human') return fail('FORBIDDEN', 'Dokument zatwierdza wylacznie czlowiek; agent nie ma tego prawa.');
  if (!who.isActive) return fail('FORBIDDEN', 'Konto zatwierdzajacego jest nieaktywne.');
  const step = steps.find((s) => s.stepNo === stepNo);
  if (!step) return fail('NOT_FOUND', `Brak kroku ${stepNo} w obiegu.`);
  if (step.status !== 'pending') return fail('CONFLICT', `Krok ${stepNo} zostal juz rozstrzygniety.`);
  const cur = currentStep(steps);
  if (!cur || cur.stepNo !== stepNo) return fail('CONFLICT', `Najpierw nalezy rozstrzygnac krok ${cur?.stepNo ?? '?'}.`);
  if (who.role !== step.requiredRole) return fail('FORBIDDEN', `Krok ${stepNo} wymaga roli ${step.requiredRole}.`);
  const decided: WorkflowStep = {
    ...step, status: decision === 'approve' ? 'approved' : 'rejected',
    decidedByPersonId: who.personId, decidedAt: at, comment,
  };
  const rest = steps.map((s) => (s.stepNo === stepNo ? decided : s));
  const outcome = decision === 'reject' ? 'rejected' : rest.every((s) => s.status === 'approved') ? 'approved' : 'open';
  return { ok: true, step: decided, outcome };
}
