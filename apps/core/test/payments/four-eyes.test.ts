import { describe, expect, it } from 'vitest';
import { DEFAULT_TWO_PERSON_THRESHOLD_MINOR, evaluateFourEyes, requiredApprovals } from '../../src/policy/four-eyes.js';

const cfg = { thresholdMinor: DEFAULT_TWO_PERSON_THRESHOLD_MINOR, authorizedRoles: ['cfo', 'accountant'] };
const base = { authorPersonId: 'author', amountMinor: 500_000n, sameBeneficiaryTodayMinor: 0n, newBeneficiary: false };

describe('four-eyes', () => {
  it('ponizej progu wystarczy 1 zatwierdzenie', () => {
    expect(evaluateFourEyes(cfg, { ...base, approvals: [{ personId: 'p1', role: 'cfo' }] })).toMatchObject({ ok: true, required: 1 });
  });
  it('powyzej progu potrzeba 2 roznych osob', () => {
    const i = { ...base, amountMinor: 1_000_001n };
    expect(evaluateFourEyes(cfg, { ...i, approvals: [{ personId: 'p1', role: 'cfo' }] })).toMatchObject({ ok: false, code: 'APPROVALS_MISSING' });
    expect(
      evaluateFourEyes(cfg, { ...i, approvals: [{ personId: 'p1', role: 'cfo' }, { personId: 'p1', role: 'accountant' }] }),
    ).toMatchObject({ ok: false, code: 'APPROVALS_MISSING', counted: 1 });
    expect(
      evaluateFourEyes(cfg, { ...i, approvals: [{ personId: 'p1', role: 'cfo' }, { personId: 'p2', role: 'accountant' }] }),
    ).toMatchObject({ ok: true, required: 2 });
  });
  it('dokladnie na progu: 1 osoba', () => {
    expect(requiredApprovals(cfg, { ...base, amountMinor: 1_000_000n })).toBe(1);
  });
  it('nowy beneficjent zawsze 2 osoby', () => {
    expect(requiredApprovals(cfg, { ...base, newBeneficiary: true })).toBe(2);
  });
  it('autor szkicu nie moze zatwierdzac', () => {
    expect(evaluateFourEyes(cfg, { ...base, approvals: [{ personId: 'author', role: 'cfo' }] })).toMatchObject({ ok: false, code: 'SELF_APPROVAL' });
  });
  it('rola spoza listy jest odrzucona', () => {
    expect(evaluateFourEyes(cfg, { ...base, approvals: [{ personId: 'p1', role: 'intern' }] })).toMatchObject({ ok: false, code: 'NOT_AUTHORIZED' });
  });
  it('dzielenie kwoty nie omija progu', () => {
    expect(requiredApprovals(cfg, { ...base, amountMinor: 600_000n, sameBeneficiaryTodayMinor: 600_000n })).toBe(2);
  });
});
