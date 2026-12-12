import { describe, expect, it } from 'vitest';
import { buildAnswers, normalizeQuestions, normalizeRecommendation, normalizeRoleDraft, validateRoleForm } from '../src/ui/small-team-model';

describe('small-team-model', () => {
  it('pytania i rekomendacja: odporne na złe kształty', () => {
    expect(normalizeQuestions({ questions: [{ id: 'a', text: 'T' }, { id: 1 }] })).toEqual([{ id: 'a', text: 'T' }]);
    expect(normalizeQuestions(null)).toEqual([]);
    expect(normalizeRecommendation({}).empty).toBe(true);
    const r = normalizeRecommendation({ recommendation: { roles: [{ code: 'x', label: 'X', duties: ['d', 5] }] } });
    expect(r.roles).toEqual([{ code: 'x', label: 'X', duties: ['d'] }]);
  });
  it('odpowiedzi: brak zaznaczenia = false dla każdego pytania', () => {
    expect(buildAnswers([{ id: 'a', text: '' }, { id: 'b', text: '' }], new Set(['b']))).toEqual({ a: false, b: true });
  });
  it('walidacja formularza roli zgodna z limitami API', () => {
    expect(validateRoleForm({ roleName: 'ab', position: '', duties: '', ownerRef: '' }).ok).toBe(false);
    const ok = validateRoleForm({ roleName: 'Koordynator zwrotów', position: 'Koordynator', duties: 'Przyjmuje zgłoszenia\n\nRaportuje tygodniowo', ownerRef: 'Kierownik' });
    expect(ok.ok && ok.body.duties).toEqual(['Przyjmuje zgłoszenia', 'Raportuje tygodniowo']);
  });
  it('podgląd szkicu: etykiety polityk po polsku, płatności czekają na zgodę', () => {
    const d = normalizeRoleDraft({ draft: { id: 'i', status: 'draft', source: 'template', project: { title: 'R', description: 'D', duties: ['x'], scope: { in: ['a'], out: ['b'] }, permissions: { tools: ['query_domain'] }, requiredModules: [], approvalPolicies: [{ category: 'payment', mode: 'require_approval' }] } } });
    expect(d?.policies[0]?.mode).toBe('czeka na Twoją zgodę');
    expect(normalizeRoleDraft({})).toBeUndefined();
  });
});
