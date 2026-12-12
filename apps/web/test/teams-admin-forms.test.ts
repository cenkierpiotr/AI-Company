import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CreateTeamForm, AddMemberForm, RemoveMemberButton } from '../src/components/TeamAdminForms.js';
import { DelegationsPanel, buildDelegationPayload, type DelegationView } from '../src/components/DelegationsPanel.js';
import { TeamsView } from '../src/components/TeamsView.js';

const T = '11111111-1111-4111-8111-111111111111';
const P = '22222222-2222-4222-8222-222222222222';
const team = { id: T, name: 'Zespół A', project_ref: null, members: [{ person_id: P, kind: 'human' as const, role: 'lead' as const }], effective_permissions: ['read'] };

describe('formularze zespolow', () => {
  it('tworzenie zespolu: pola z etykietami', () => {
    const html = renderToStaticMarkup(createElement(CreateTeamForm));
    expect(html).toMatch(/<label[^>]*for="team-name"/);
    expect(html).toMatch(/<input[^>]*id="team-name"/);
    expect(html).toContain('Utwórz zespół');
  });
  it('dodanie czlonka i usuniecie', () => {
    const add = renderToStaticMarkup(createElement(AddMemberForm, { teamId: T }));
    expect(add).toMatch(/<input[^>]*name="person_id"/);
    expect(add).toContain('lider');
    expect(renderToStaticMarkup(createElement(RemoveMemberButton, { teamId: T, personId: P }))).toContain('Usuń');
  });
  it('TeamsView: formularze tylko dla admina', () => {
    const ro = renderToStaticMarkup(createElement(TeamsView, { teams: [team] }));
    expect(ro).not.toContain('Utwórz zespół');
    const rw = renderToStaticMarkup(createElement(TeamsView, { teams: [team], canEdit: true }));
    expect(rw).toContain('Utwórz zespół');
    expect(rw).toContain('Dodaj członka');
    expect(rw).toContain('Usuń');
  });
});

describe('delegacje', () => {
  const d: DelegationView = { id: '33333333-3333-4333-8333-333333333333', from_person_id: P, to_person_id: T, scope: 'all', valid_from: '2026-12-01T08:00:00.000Z', valid_to: '2026-12-10T08:00:00.000Z', reason_code: 'vacation', created_by: P, revoked_at: null };
  it('panel: lista z przyciskiem odwolania i formularz', () => {
    const html = renderToStaticMarkup(createElement(DelegationsPanel, { delegations: [d] }));
    expect(html).toContain('Odwołaj');
    expect(html).toContain('Utwórz zastępstwo');
    expect(html).toContain('vacation');
  });
  it('stan pusty i blad', () => {
    expect(renderToStaticMarkup(createElement(DelegationsPanel, { delegations: [] }))).toContain('Brak aktywnych zastępstw');
    expect(renderToStaticMarkup(createElement(DelegationsPanel, { delegations: [], error: 'Awaria' }))).toContain('Awaria');
  });
  it('buildDelegationPayload zamienia datetime-local na ISO UTC', () => {
    const p = buildDelegationPayload({ from_person_id: P, to_person_id: T, scope: 'all', valid_from: '2026-12-01T08:00', valid_to: '2026-12-10T08:00', reason_code: 'other' });
    expect(p.valid_from).toBe(new Date('2026-12-01T08:00').toISOString());
    expect(p.reason_code).toBe('other');
  });
  it('buildDelegationPayload odrzuca niepoprawna date', () => {
    expect(() => buildDelegationPayload({ from_person_id: P, to_person_id: T, scope: 'all', valid_from: '', valid_to: 'x', reason_code: 'other' })).toThrow();
  });
});

describe('wywolania API', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('endpointy i metody', async () => {
    const { teamApi, delegationApi } = await import('../src/api/teams.js');
    const calls: Array<[string, string, unknown]> = [];
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string }) => {
      calls.push([init.method ?? 'GET', url, init.body ? JSON.parse(init.body) : undefined]);
      return new Response(JSON.stringify({ csrf_token: 'x' }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    await teamApi.create({ name: 'A', project_ref: null });
    await teamApi.addMember(T, { person_id: P, role: 'member' });
    await teamApi.removeMember(T, P);
    await delegationApi.revoke('d1');
    const sig = calls.filter(([, u]) => !u.includes('auth/me')).map(([m, u]) => `${m} ${u}`);
    expect(sig).toEqual([
      'POST /api/v1/teams',
      `POST /api/v1/teams/${T}/members`,
      `DELETE /api/v1/teams/${T}/members/${P}`,
      'DELETE /api/v1/org/delegations/d1',
    ]);
  });
});
