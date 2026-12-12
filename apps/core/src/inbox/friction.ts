import type { InboxZone } from '@acos/contracts';

// Tarcie poznawcze przeciw rubber-stampingowi (compliance 1.7). Wszystkie progi deterministyczne.
export const CRITICAL_MIN_DWELL_MS = 3000;
export const CRITICAL_REQUIRED_SECTIONS = 2;
export const BURST_WINDOW_MS = 120_000;
export const BURST_THRESHOLD = 5;
export const AUDIT_SAMPLE_RATE = 0.05;

export interface Friction {
  min_dwell_ms: number;
  required_sections: number;
}

export interface FrictionIssue {
  field: 'expanded_sections' | 'dwell' | 'reason';
  message: string;
}

// Próbka audytowa wymaga pełnej weryfikacji (review:R6), czyli takiego samego tarcia jak strefa critical.
export function frictionFor(item: { zone: InboxZone; auditSample: boolean }): Friction {
  return item.zone === 'critical' || item.auditSample
    ? { min_dwell_ms: CRITICAL_MIN_DWELL_MS, required_sections: CRITICAL_REQUIRED_SECTIONS }
    : { min_dwell_ms: 0, required_sections: 0 };
}

export function checkFriction(f: Friction, seen: { expandedSections: number; dwellMs: number | null }): FrictionIssue[] {
  const issues: FrictionIssue[] = [];
  if (seen.expandedSections < f.required_sections) {
    issues.push({ field: 'expanded_sections', message: `Otwórz co najmniej ${f.required_sections} sekcje podglądu przed decyzją.` });
  }
  if ((seen.dwellMs ?? 0) < f.min_dwell_ms) {
    issues.push({ field: 'dwell', message: `Poczekaj co najmniej ${f.min_dwell_ms / 1000} s od wyświetlenia pozycji.` });
  }
  return issues;
}

// Czasy (ms) ostatnich zatwierdzeń tego samego decydenta; używane wyłącznie do tarcia, nie do raportów.
export function burstNeedsReason(recentApprovalMs: readonly number[], nowMs: number): boolean {
  return recentApprovalMs.filter((t) => nowMs - t <= BURST_WINDOW_MS).length >= BURST_THRESHOLD;
}

export function shouldAuditSample(zone: InboxZone, rng: () => number): boolean {
  return zone === 'routine' && rng() < AUDIT_SAMPLE_RATE;
}
