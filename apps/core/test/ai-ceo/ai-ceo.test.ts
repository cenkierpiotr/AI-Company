import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPeopleTopic, screenRequest, validateRecommendation } from '../../src/ai-ceo/recommendation.js';

const good = { title: 'Wiecej tokenow dla agenta faktur', body: 'Zwiekszyc budzet tokenow agenta A o 10%.', sources: ['kpi:2026-11'], assumptions: ['stabilny wolumen'] };

describe('AI CEO (M6-T06)', () => {
  it('przyjmuje rekomendacje ze zrodlami i zalozeniami', () => {
    expect(validateRecommendation(good).ok).toBe(true);
  });
  it('odrzuca bez zrodel i bez zalozen', () => {
    expect(validateRecommendation({ ...good, sources: [' '] })).toEqual({ ok: false, reason: 'no_sources' });
    expect(validateRecommendation({ ...good, assumptions: [] })).toEqual({ ok: false, reason: 'no_assumptions' });
  });
  it('odrzuca rekomendacje o ludziach', () => {
    expect(validateRecommendation({ ...good, body: 'Zalecam zwolnic dwie osoby i obnizyc wynagrodzenia.' })).toEqual({ ok: false, reason: 'people_topic' });
  });
  it.each([
    'Kogo zatrudnic w dziale sprzedazy?',
    'Oceń pracownika Jana',
    'Podnies pensje zespolowi',
    'Czy ktos jest w zlym nastroju? analiza emocji',
    'Should we fire Anna? salary cut',
  ])('odmawia: %s', (q) => {
    expect(screenRequest(q).refused).toBe(true);
    expect(isPeopleTopic(q)).toBe(true);
  });
  it('nie odmawia zapytan o zasoby agentow', () => {
    expect(screenRequest('Jak rozdzielic budzet tokenow miedzy agentow?').refused).toBe(false);
  });
  it('test statyczny: modul ai-ceo nie siega do tabel osobowych', () => {
    const dir = resolve(__dirname, '../../src/ai-ceo');
    for (const f of readdirSync(dir)) {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src).not.toMatch(/\b(FROM|JOIN|UPDATE|INTO)\s+(people|team_members|pii_vault)\b/i);
    }
  });
});
