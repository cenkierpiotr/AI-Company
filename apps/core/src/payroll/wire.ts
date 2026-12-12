import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { clampRetentionDays, PAYROLL_MAX_RETENTION_DAYS, PAYROLL_MIN_RETENTION_DAYS } from '../compliance/retention-minimums.js';
import { PayrollService } from './service.js';
import { PgPayrollStore, type PayrollStore } from './store.js';
import type { DeductionsPort } from './types.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne PAYROLL_ENABLED=1 go wlacza. */
export const isPayrollEnabled = (env: Env): boolean => env['PAYROLL_ENABLED'] === '1';

/** PAYROLL_RETENTION_DAYS (4015-18250); wartosci spoza zakresu = minimum ustawowe. */
export function parsePayrollRetentionDays(env: Env): number {
  const d = Number(env['PAYROLL_RETENTION_DAYS']);
  return clampRetentionDays(d, PAYROLL_MIN_RETENTION_DAYS, PAYROLL_MAX_RETENTION_DAYS);
}

export interface PayrollWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  inbox: InboxSink;
  audit: AuditSink;
  /** Port stawek potracen (do czasu wpiecia parametrow ksiegowych: FakeDeductionsPort). */
  deductions: DeductionsPort;
  store?: PayrollStore;
}

/** Zwraca undefined gdy modul wylaczony. */
export function createPayroll(w: PayrollWiring): { service: PayrollService } | undefined {
  if (!isPayrollEnabled(w.env)) return undefined;
  return { service: new PayrollService({ clock: w.clock, store: w.store ?? new PgPayrollStore(w.db), deductions: w.deductions, inbox: w.inbox, audit: w.audit, retentionDays: parsePayrollRetentionDays(w.env) }) };
}
