import { describe, expect, it } from 'vitest';
import { ACCIDENT_RETENTION_DAYS } from '../../src/bhp-esg/types.js';
import {
  ACCIDENT_MIN_RETENTION_DAYS,
  ACCOUNTING_MIN_RETENTION_DAYS,
  clampRetentionDays,
  PAYROLL_MAX_RETENTION_DAYS,
  PAYROLL_MIN_RETENTION_DAYS,
  STATUTORY_RETENTION_MINIMUMS,
} from '../../src/compliance/retention-minimums.js';
import { DEFAULT_PAYROLL_RETENTION_DAYS } from '../../src/payroll/service.js';
import { parsePayrollRetentionDays } from '../../src/payroll/wire.js';

// Test pilnujacy minimow ustawowych retencji (docs/compliance/retencja-ustawowa.md).
describe('retencja ustawowa: minima', () => {
  it('ksiegi i dokumenty ksiegowe: co najmniej 5 lat', () => {
    expect(ACCOUNTING_MIN_RETENTION_DAYS).toBeGreaterThanOrEqual(5 * 365);
  });

  it('dokumentacja placowa i pracownicza: co najmniej 10 lat, domyslna nie krotsza', () => {
    expect(PAYROLL_MIN_RETENTION_DAYS).toBeGreaterThanOrEqual(10 * 365);
    expect(DEFAULT_PAYROLL_RETENTION_DAYS).toBeGreaterThanOrEqual(PAYROLL_MIN_RETENTION_DAYS);
  });

  it('dokumentacja powypadkowa: co najmniej 10 lat', () => {
    expect(ACCIDENT_RETENTION_DAYS).toBeGreaterThanOrEqual(10 * 365);
    expect(ACCIDENT_RETENTION_DAYS).toBeGreaterThanOrEqual(ACCIDENT_MIN_RETENTION_DAYS);
  });

  it('konfiguracja env nie skroci retencji plac ponizej minimum', () => {
    for (const bad of ['1', '365', '1095', '3650', '4014', 'abc', '', '99999999']) {
      expect(parsePayrollRetentionDays({ PAYROLL_RETENTION_DAYS: bad })).toBe(PAYROLL_MIN_RETENTION_DAYS);
    }
    expect(parsePayrollRetentionDays({ PAYROLL_RETENTION_DAYS: String(PAYROLL_MAX_RETENTION_DAYS) })).toBe(PAYROLL_MAX_RETENTION_DAYS);
    expect(parsePayrollRetentionDays({})).toBe(PAYROLL_MIN_RETENTION_DAYS);
  });

  it('clampRetentionDays: wartosc ponizej minimum lub niecalkowita daje minimum', () => {
    expect(clampRetentionDays(5, 100, 200)).toBe(100);
    expect(clampRetentionDays(150.5, 100, 200)).toBe(100);
    expect(clampRetentionDays(150, 100, 200)).toBe(150);
    expect(clampRetentionDays(201, 100, 200)).toBe(100);
  });

  it('rejestr klas dokumentow ma podstawe prawna i minima >= 5 lat', () => {
    for (const [k, v] of Object.entries(STATUTORY_RETENTION_MINIMUMS)) {
      expect(v.basis.length, k).toBeGreaterThan(5);
      expect(v.days, k).toBeGreaterThanOrEqual(5 * 365);
    }
  });
});
