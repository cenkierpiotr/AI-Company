import { describe, expect, it } from 'vitest';
import { AssignmentError, activeAssignments, isAccredited, validateAssignment } from '../../src/org/index.js';

const a = (fromDate: string, toDate: string | null, personId = 'p1', positionId = 's1') => ({
  id: 'x', personId, positionId, fromDate, toDate,
});
const code = (fn: () => void): string | undefined => {
  try {
    fn();
  } catch (e) {
    return e instanceof AssignmentError ? e.code : 'OTHER';
  }
  return undefined;
};

describe('przypisania do stanowisk', () => {
  const existing = [a('2026-01-01', '2026-06-30')];
  it('odrzuca odwrócony zakres i zły format', () => {
    expect(code(() => validateAssignment([], a('2026-06-30', '2026-01-01')))).toBe('INVALID_RANGE');
    expect(code(() => validateAssignment([], a('2026/01/01', null)))).toBe('INVALID_RANGE');
  });
  it('odrzuca nakładanie tej samej osoby na to samo stanowisko, dopuszcza inne', () => {
    expect(code(() => validateAssignment(existing, a('2026-06-30', null)))).toBe('OVERLAP');
    expect(code(() => validateAssignment(existing, a('2026-07-01', null)))).toBeUndefined();
    expect(code(() => validateAssignment(existing, a('2026-03-01', null, 'p2')))).toBeUndefined();
    expect(code(() => validateAssignment(existing, a('2026-03-01', null, 'p1', 's2')))).toBeUndefined();
  });
  it('aktywne przypisania na dzień (granice włącznie)', () => {
    const list = [a('2026-01-01', '2026-06-30'), a('2026-07-01', null)];
    expect(activeAssignments(list, '2026-06-30')).toHaveLength(1);
    expect(activeAssignments(list, '2026-07-01')).toHaveLength(1);
    expect(activeAssignments(list, '2025-12-31')).toHaveLength(0);
  });
});

describe('akredytacja agenta-pracownika', () => {
  it('tylko niepusta referencja', () => {
    expect(isAccredited(undefined)).toBe(false);
    expect(isAccredited({ agentId: 'a', accreditationRef: null })).toBe(false);
    expect(isAccredited({ agentId: 'a', accreditationRef: '  ' })).toBe(false);
    expect(isAccredited({ agentId: 'a', accreditationRef: 'acc-1' })).toBe(true);
  });
});
