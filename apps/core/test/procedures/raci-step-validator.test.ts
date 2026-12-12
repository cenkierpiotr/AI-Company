import { describe, expect, it } from 'vitest';
import { ProcedureStepSchema } from '@acos/contracts';
import {
  assertProcedureReviewable,
  validateProcedureSteps,
  type ProcedureDraft,
  type ProcedureDirectory,
} from '../../src/procedures/raci-validator.js';

const H1 = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
const H2 = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000002';
const AG = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000003';
const GHOST = 'bbbbbbbb-bbbb-4bbb-8bbb-0000000000ff';

const dir: ProcedureDirectory = {
  kindOf: (id) => (id === H1 || id === H2 ? 'human' : id === AG ? 'agent' : null),
};

const step = (no: number, over: Record<string, unknown> = {}) =>
  ProcedureStepSchema.parse({
    no,
    action: `Krok ${no}`,
    raci: { responsible: [AG], accountable: H1 },
    ...over,
  });

const fieldsOf = (r: ReturnType<typeof validateProcedureSteps>) => (r.ok ? [] : (r.error.field_errors ?? []));

describe('ProcedureStepSchema', () => {
  it('odrzuca krok bez responsible i bez accountable', () => {
    expect(ProcedureStepSchema.safeParse({ no: 1, action: 'x', raci: { responsible: [], accountable: H1 } }).success).toBe(false);
    expect(ProcedureStepSchema.safeParse({ no: 1, action: 'x', raci: { responsible: [AG] } }).success).toBe(false);
  });
  it('accountable jest pojedynczym id (tablica odrzucona)', () => {
    expect(ProcedureStepSchema.safeParse({ no: 1, action: 'x', raci: { responsible: [AG], accountable: [H1, H2] } }).success).toBe(false);
  });
  it('wypelnia domyslne puste listy', () => {
    const s = step(1);
    expect(s.inputs).toEqual([]);
    expect(s.raci.consulted).toEqual([]);
  });
});

describe('validateProcedureSteps', () => {
  it('poprawne kroki przechodza; agent moze byc responsible', () => {
    expect(validateProcedureSteps([step(1), step(2, { raci: { responsible: [AG, H2], accountable: H2 } })], dir).ok).toBe(true);
  });
  it('agent jako accountable: blad z numerem kroku', () => {
    const r = validateProcedureSteps([step(1), step(2, { raci: { responsible: [H1], accountable: AG } })], dir);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('RACI_INVALID');
    expect(fieldsOf(r).map((f) => f.field)).toEqual(['steps[2].raci.accountable']);
    expect(fieldsOf(r)[0]?.message).toContain('Krok 2');
  });
  it('nieistniejaca osoba w dowolnej roli RACI: blad wskazujacy krok i pole', () => {
    const r = validateProcedureSteps([step(1, { raci: { responsible: [GHOST], accountable: H1, informed: [GHOST] } })], dir);
    expect(fieldsOf(r).map((f) => f.field).sort()).toEqual(['steps[1].raci.informed', 'steps[1].raci.responsible']);
  });
  it('powtorzone lub niesekwencyjne numery krokow', () => {
    const r = validateProcedureSteps([step(1), step(1)], dir);
    expect(fieldsOf(r).some((f) => f.field === 'steps[2].no')).toBe(true);
    const gap = validateProcedureSteps([step(1), step(3)], dir);
    expect(gap.ok).toBe(false);
  });
  it('pusta lista krokow jest bledem', () => {
    expect(validateProcedureSteps([], dir).ok).toBe(false);
  });
});

describe('assertProcedureReviewable (draft -> in_review)', () => {
  const base: ProcedureDraft = { ownerPersonId: H1, steps: [step(1)] };
  it('null gdy wszystko poprawne; pole ISO nieobowiazkowe', () => {
    expect(assertProcedureReviewable(base, dir)).toBeNull();
    expect(assertProcedureReviewable({ ...base, isoClauseRefs: ['ISO 9001 8.1'] }, dir)).toBeNull();
  });
  it('brak wlasciciela blokuje przejscie', () => {
    const e = assertProcedureReviewable({ ...base, ownerPersonId: null }, dir);
    expect(e?.field_errors?.[0]?.field).toBe('owner_person_id');
  });
  it('wlasciciel musi byc czlowiekiem', () => {
    expect(assertProcedureReviewable({ ...base, ownerPersonId: AG }, dir)?.field_errors?.[0]?.field).toBe('owner_person_id');
  });
  it('krok bez poprawnego accountable blokuje przejscie z numerem kroku', () => {
    const e = assertProcedureReviewable({ ...base, steps: [step(1), step(2, { raci: { responsible: [H1], accountable: AG } })] }, dir);
    expect(e?.code).toBe('RACI_INVALID');
    expect(JSON.stringify(e?.field_errors)).toContain('Krok 2');
  });
});
