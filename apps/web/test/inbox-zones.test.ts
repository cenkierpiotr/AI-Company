import { describe, expect, it } from 'vitest';
import { ZONE_LABELS, ZONE_ORDER, effectiveZone, groupByZone } from '../src/inbox/zones.js';

const item = (zone: 'critical' | 'attention' | 'routine', taint?: 'trusted' | 'internal' | 'untrusted', id = 'i') => ({
  id,
  zone,
  ...(taint ? { taint } : {}),
});

describe('effectiveZone: untrusted nigdy w rutynowej', () => {
  it('untrusted z routine przechodzi do attention', () => {
    expect(effectiveZone(item('routine', 'untrusted'))).toBe('attention');
  });
  it('critical zostaje critical także dla untrusted', () => {
    expect(effectiveZone(item('critical', 'untrusted'))).toBe('critical');
  });
  it('trusted/internal/brak taintu nie zmieniają strefy z API', () => {
    for (const t of ['trusted', 'internal', undefined] as const) expect(effectiveZone(item('routine', t))).toBe('routine');
    expect(effectiveZone(item('attention', 'trusted'))).toBe('attention');
  });
});

describe('groupByZone', () => {
  it('trzy strefy w kolejności critical, attention, routine, zachowuje kolejność wejścia', () => {
    expect(ZONE_ORDER).toEqual(['critical', 'attention', 'routine']);
    const g = groupByZone([item('routine', 'untrusted', 'a'), item('routine', 'internal', 'b'), item('critical', undefined, 'c'), item('attention', undefined, 'd')]);
    expect(g.critical.map((i) => i.id)).toEqual(['c']);
    expect(g.attention.map((i) => i.id)).toEqual(['a', 'd']);
    expect(g.routine.map((i) => i.id)).toEqual(['b']);
  });
  it('żadna pozycja untrusted nie trafia do routine (własność)', () => {
    const items = (['critical', 'attention', 'routine'] as const).flatMap((z) =>
      (['trusted', 'internal', 'untrusted'] as const).map((t, n) => item(z, t, `${z}-${t}-${n}`)),
    );
    expect(groupByZone(items).routine.some((i) => i.taint === 'untrusted')).toBe(false);
  });
  it('polskie etykiety stref', () => {
    expect(ZONE_LABELS).toEqual({ critical: 'Krytyczne', attention: 'Wymaga uwagi', routine: 'Rutynowe' });
  });
});
