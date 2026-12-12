// Tarcie poznawcze (T09), lustro progów z core: strefa krytyczna i próbka audytu wymagają
// otwarcia sekcji i minimalnego czasu od pierwszego wyświetlenia szkicu. Serwer i tak weryfikuje.
export interface FrictionDto {
  min_dwell_ms: number;
  required_sections: number;
}

export interface FrictionState {
  ready: boolean;
  missingSections: number;
  remainingMs: number;
}

export function frictionState(f: FrictionDto, expandedSections: number, dwellMs: number): FrictionState {
  const missingSections = Math.max(0, f.required_sections - expandedSections);
  const remainingMs = Math.max(0, f.min_dwell_ms - Math.max(0, dwellMs));
  return { ready: missingSections === 0 && remainingMs === 0, missingSections, remainingMs };
}

export function frictionHint(s: FrictionState): string {
  if (s.ready) return '';
  const parts: string[] = [];
  if (s.missingSections > 0) parts.push(`otwórz jeszcze sekcje: ${s.missingSections}`);
  if (s.remainingMs > 0) parts.push(`poczekaj ${Math.ceil(s.remainingMs / 1000)} s`);
  return `Przed zatwierdzeniem: ${parts.join(', ')}.`;
}

export interface MetricsDto {
  total: number;
  median_decision_ms: number | null;
  edit_rate: number;
  audit_samples: number;
  control: { shown: number; caught: number; missed: number; hit_rate: number | null };
}

export function formatPercent(v: number | null): string {
  return v === null ? 'brak danych' : `${(v * 100).toFixed(0)}%`;
}
