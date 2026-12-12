import { describe, expect, it } from 'vitest';
import { NAV_ITEMS, visibleNav } from '../src/nav.js';

describe('rejestr nawigacji (punkt rozszerzeń dla T08/T10/T13/T15)', () => {
  it('ma unikalne href i polskie etykiety', () => {
    const hrefs = NAV_ITEMS.map((i) => i.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const i of NAV_ITEMS) expect(i.label.length).toBeGreaterThan(0);
  });

  it('viewer widzi tylko pozycje dla viewer, admin widzi wszystkie', () => {
    const viewer = visibleNav('viewer');
    expect(viewer.every((i) => i.minRole === 'viewer')).toBe(true);
    expect(viewer.some((i) => i.href === '/')).toBe(true);
    expect(visibleNav('admin')).toHaveLength(NAV_ITEMS.length);
  });

  it('approver widzi pozycje viewer i approver, ale nie admin', () => {
    const a = visibleNav('approver');
    expect(a.every((i) => i.minRole !== 'admin')).toBe(true);
  });
});
