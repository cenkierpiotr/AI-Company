import { describe, expect, it } from 'vitest';
import { buildDecisionBody, formatDecisionTime } from '../src/inbox/decision.js';
import { NAV_ITEMS, visibleNav } from '../src/nav.js';

describe('buildDecisionBody (zgodne z DecisionBodySchema core, strict)', () => {
  it('approve: tylko decision', () => {
    expect(buildDecisionBody({ kind: 'approve' })).toEqual({ decision: 'approve' });
  });
  it('edit: decision + edited_payload, bez reason gdy puste', () => {
    expect(buildDecisionBody({ kind: 'edit', editedPayload: { body: 'x' } })).toEqual({ decision: 'edit', edited_payload: { body: 'x' } });
  });
  it('reject: opcjonalny powód, puste znaki pomijane', () => {
    expect(buildDecisionBody({ kind: 'reject', reason: 'Zły adresat' })).toEqual({ decision: 'reject', reason: 'Zły adresat' });
    expect(buildDecisionBody({ kind: 'reject', reason: '   ' })).toEqual({ decision: 'reject' });
  });
  it('edit bez payloadu to błąd (nie wysyłamy niepoprawnego żądania)', () => {
    expect(() => buildDecisionBody({ kind: 'edit' })).toThrow();
  });
});

describe('formatDecisionTime (czas decyzji)', () => {
  it('sekundy z jednym miejscem po przecinku, po polsku', () => {
    expect(formatDecisionTime(3240)).toBe('3,2 s');
    expect(formatDecisionTime(0)).toBe('0,0 s');
    expect(formatDecisionTime(-5)).toBe('0,0 s');
  });
  it('powyżej minuty: min i s', () => {
    expect(formatDecisionTime(125_000)).toBe('2 min 5 s');
  });
});

describe('nawigacja: Skrzynka decyzji', () => {
  it('jest w NAV_ITEMS z minRole approver; viewer jej nie widzi', () => {
    const i = NAV_ITEMS.find((n) => n.href === '/inbox');
    expect(i).toEqual({ href: '/inbox', label: 'Skrzynka decyzji', minRole: 'approver' });
    expect(visibleNav('viewer').some((n) => n.href === '/inbox')).toBe(false);
    expect(visibleNav('approver').some((n) => n.href === '/inbox')).toBe(true);
  });
});
