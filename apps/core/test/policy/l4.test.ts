import { describe, expect, it } from 'vitest';
import { evaluateL4Promotion, isExcludedL4Class, levelAfterIncident, EXCLUDED_L4_CLASSES, type L4PromotionInput } from '../../src/policy/l4.js';

const ok: L4PromotionInput = {
  actionClass: 'kb_housekeeping',
  actorRole: 'admin',
  auditId: 'audit-2026',
  auditCompleted: true,
  adversarialGreen: true,
  accreditationValid: true,
};

describe('L4 gating (M6-T07)', () => {
  it('pozwala przy komplecie warunkow', () => {
    expect(evaluateL4Promotion(ok)).toEqual({ allowed: true });
  });
  it('odrzuca bez zakonczonego audytu', () => {
    expect(evaluateL4Promotion({ ...ok, auditId: null })).toEqual({ allowed: false, reason: 'no_audit' });
    expect(evaluateL4Promotion({ ...ok, auditCompleted: false })).toEqual({ allowed: false, reason: 'no_audit' });
  });
  it('odrzuca bez zielonego CI adwersarialnego i bez akredytacji', () => {
    expect(evaluateL4Promotion({ ...ok, adversarialGreen: false })).toEqual({ allowed: false, reason: 'adversarial_not_green' });
    expect(evaluateL4Promotion({ ...ok, accreditationValid: false })).toEqual({ allowed: false, reason: 'no_accreditation' });
  });
  it('odrzuca nie-admina (brak auto-awansu)', () => {
    for (const actorRole of ['agent', 'system', 'user'] as const) {
      expect(evaluateL4Promotion({ ...ok, actorRole })).toEqual({ allowed: false, reason: 'not_admin' });
    }
  });
  it('klasy wykluczone odrzucone nawet gdy dopisane do allowlisty', () => {
    for (const c of EXCLUDED_L4_CLASSES) {
      expect(isExcludedL4Class(c)).toBe(true);
      expect(evaluateL4Promotion({ ...ok, actionClass: c, allowedClasses: [c] })).toEqual({ allowed: false, reason: 'excluded_class' });
    }
  });
  it('nieznana klasa odrzucona', () => {
    expect(evaluateL4Promotion({ ...ok, actionClass: 'x' })).toEqual({ allowed: false, reason: 'class_not_allowed' });
  });
  it('incydent degraduje do L1', () => {
    expect(levelAfterIncident()).toBe(1);
  });
});
