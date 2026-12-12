export type Zone = 'critical' | 'attention' | 'routine';
export type Taint = 'trusted' | 'internal' | 'untrusted';

export const ZONE_ORDER: readonly Zone[] = ['critical', 'attention', 'routine'];
export const ZONE_LABELS: Record<Zone, string> = { critical: 'Krytyczne', attention: 'Wymaga uwagi', routine: 'Rutynowe' };

interface Zoned {
  zone: Zone;
  taint?: Taint | undefined;
}

// Obrona w głębi: nawet jeśli API zwróci routine, pozycja untrusted nigdy nie jest w strefie rutynowej.
export function effectiveZone(item: Zoned): Zone {
  return item.zone === 'routine' && item.taint === 'untrusted' ? 'attention' : item.zone;
}

export function groupByZone<T extends Zoned>(items: readonly T[]): Record<Zone, T[]> {
  const g: Record<Zone, T[]> = { critical: [], attention: [], routine: [] };
  for (const i of items) g[effectiveZone(i)].push(i);
  return g;
}
