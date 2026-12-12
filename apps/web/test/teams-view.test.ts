import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TeamsView } from '../src/components/TeamsView.js';
import { NAV_ITEMS, visibleNav } from '../src/nav.js';

const team = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Zespół A',
  project_ref: 'proj-1',
  members: [
    { person_id: '22222222-2222-4222-8222-222222222222', kind: 'human' as const, role: 'lead' as const },
    { person_id: '33333333-3333-4333-8333-333333333333', kind: 'agent' as const, role: 'member' as const },
  ],
  effective_permissions: ['read', 'write'],
};

describe('TeamsView', () => {
  it('renderuje zespol, czlonkow i uprawnienia wspolne', () => {
    const html = renderToStaticMarkup(createElement(TeamsView, { teams: [team] }));
    expect(html).toContain('Zespół A');
    expect(html).toContain('lider');
    expect(html).toContain('agent');
    expect(html).toContain('read, write');
  });
  it('stan pusty i blad', () => {
    expect(renderToStaticMarkup(createElement(TeamsView, { teams: [] }))).toContain('Brak zespołów');
    expect(renderToStaticMarkup(createElement(TeamsView, { teams: [], error: 'Awaria' }))).toContain('Awaria');
  });
  it('nav: Zespoly dla approvera, nie dla viewera', () => {
    expect(NAV_ITEMS.some((i) => i.href === '/zespoly')).toBe(true);
    expect(visibleNav('approver').some((i) => i.href === '/zespoly')).toBe(true);
    expect(visibleNav('viewer').some((i) => i.href === '/zespoly')).toBe(false);
  });
});
