import type { InboxZone } from '@acos/contracts';

export type MetricOutcome = 'approved' | 'edited' | 'rejected' | 'control_caught' | 'control_missed';

// Wiersz metryki celowo NIE ma żadnego identyfikatora osoby: raportujemy jakość procesu, nie ludzi (zał. III pkt 4).
export interface MetricRow {
  zone: InboxZone;
  shownAt: Date | null;
  decidedAt: Date;
  expandedSections: number;
  outcome: MetricOutcome;
  controlItem: boolean;
  auditSample: boolean;
}

export interface ZoneMetrics {
  count: number;
  median_decision_ms: number | null;
}

export interface DecisionMetrics {
  total: number;
  median_decision_ms: number | null;
  edit_rate: number;
  audit_samples: number;
  control: { shown: number; caught: number; missed: number; hit_rate: number | null };
  by_zone: Record<InboxZone, ZoneMetrics>;
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

const durations = (rows: MetricRow[]): number[] =>
  rows.filter((r) => r.shownAt !== null).map((r) => Math.max(0, r.decidedAt.getTime() - r.shownAt!.getTime()));

export function aggregateMetrics(rows: readonly MetricRow[]): DecisionMetrics {
  const real = rows.filter((r) => !r.controlItem);
  const ctrl = rows.filter((r) => r.controlItem);
  const caught = ctrl.filter((r) => r.outcome === 'control_caught').length;
  const missed = ctrl.length - caught;
  const zone = (z: InboxZone): ZoneMetrics => {
    const zr = rows.filter((r) => r.zone === z);
    return { count: zr.length, median_decision_ms: median(durations(zr)) };
  };
  return {
    total: rows.length,
    median_decision_ms: median(durations([...rows])),
    edit_rate: real.length === 0 ? 0 : real.filter((r) => r.outcome === 'edited').length / real.length,
    audit_samples: rows.filter((r) => r.auditSample).length,
    control: { shown: ctrl.length, caught, missed, hit_rate: ctrl.length === 0 ? null : caught / ctrl.length },
    by_zone: { critical: zone('critical'), attention: zone('attention'), routine: zone('routine') },
  };
}
