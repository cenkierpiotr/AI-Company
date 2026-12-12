import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DashboardDto } from '../src/dashboard/model.js';
import { OfficeView } from '../src/office/OfficeView.js';
import { ReportView } from '../src/dashboard/ReportView.js';
import { AgentAvatar, EmptyState, GuideBubble, LevelBar, ProgressBar } from '../src/ui/components.js';
import { CountUp } from '../src/ui/CountUp.js';
import { normalizeDrafts, normalizePersonas } from '../src/ui/hr-model.js';
import { Onboarding } from '../src/ui/Onboarding.js';
import { LEVEL_THRESHOLDS, achievements, companyLevel, levelFromXp, nextStep, officeZone, onboardingSteps, poolAvatarSrc } from '../src/ui/model.js';

const base: DashboardDto = {
  generated_at: '2026-12-09T10:00:00Z',
  kpi: { waiting_count: 2, ai_agents: 3, human_employees: null, revenue_minor: null },
  waiting: { items: [], by_zone: {} },
  agents: [
    { id: 'a1', pending: 1, decided: 4, photo_ref: null },
    { id: 'a2', pending: 0, decided: 0, photo_ref: null },
  ],
  economics: null,
  ai_ceo: null,
  morning_report: null,
};
const html = (el: Parameters<typeof renderToStaticMarkup>[0]): string => renderToStaticMarkup(el);

describe('model gry', () => {
  it('poziom rośnie z XP i ma górną granicę', () => {
    expect(levelFromXp(0).level).toBe(1);
    expect(levelFromXp(100).level).toBe(2);
    expect(levelFromXp(99999).level).toBe(LEVEL_THRESHOLDS.length);
    expect(levelFromXp(99999).next).toBeNull();
    expect(levelFromXp(175).percent).toBe(50);
  });
  it('XP liczone z danych pulpitu', () => {
    expect(companyLevel(base).xp).toBe(4 * 10 + 3 * 25);
  });
  it('odznaki zależą od danych, następny krok prowadzi do skrzynki gdy coś czeka', () => {
    const a = Object.fromEntries(achievements(base).map((x) => [x.key, x.earned]));
    expect(a).toMatchObject({ start: true, decyzja: true, porzadek: false, zespol: true, liczby: false });
    expect(nextStep(base).href).toBe('/inbox');
    expect(nextStep({ ...base, kpi: { ...base.kpi, waiting_count: 0, ai_agents: 0 }, agents: [] }).href).toBe('/ai-hr');
  });
  it('awatar jest deterministyczny i wskazuje istniejącą pulę', () => {
    expect(poolAvatarSrc('x')).toBe(poolAvatarSrc('x'));
    expect(poolAvatarSrc('x')).toMatch(/^\/ui\/avatars\/p\d{4}-96\.webp$/);
  });
  it('dział trafia do właściwej strefy biura', () => {
    expect(officeZone('Marketing')).toBe('CMO');
    expect(officeZone('Sprzedaż')).toBe('CRO');
    expect(officeZone('Finanse')).toBe('CFO');
    expect(officeZone('Zakupy')).toBe('COO');
    expect(officeZone(undefined)).toBe('COO');
  });
  it('kroki onboardingu bez danych nie są zrobione', () => {
    expect(onboardingSteps(undefined).every((s) => !s.done)).toBe(true);
    expect(onboardingSteps(base)[0]?.done).toBe(true);
  });
});

describe('komponenty ui', () => {
  it('awatar ma plakietkę AI, alt i status', () => {
    const h = html(createElement(AgentAvatar, { id: 'a1', name: 'Agent A', status: 'waiting' }));
    expect(h).toContain('data-kind="ai"');
    expect(h).toContain('>AI<');
    expect(h).toContain('alt="awatar AI: Agent A"');
    expect(h).toContain('czeka na zgodę');
    expect(h).not.toContain('style=');
  });
  it('pasek postępu to element progress bez style', () => {
    const h = html(createElement(ProgressBar, { value: 3, max: 4, label: 'x' }));
    expect(h).toContain('<progress');
    expect(h).not.toContain('style=');
  });
  it('poziom, puste stany i przewodnik renderują tekst', () => {
    expect(html(createElement(LevelBar, { info: levelFromXp(120) }))).toContain('Poziom 2');
    expect(html(createElement(EmptyState, { kind: 'inbox', text: 'Pusto', action: { href: '/x', label: 'Idź' } }))).toContain('Idź');
    expect(html(createElement(GuideBubble, { title: 'T', text: 'Opis' }))).toContain('Następny krok');
  });
  it('licznik w SSR pokazuje wartość końcową', () => {
    expect(html(createElement(CountUp, { value: 42 }))).toContain('42');
  });
});

describe('widoki', () => {
  it('biuro: strefy działów i hol z agentami, bez mocków', () => {
    const h = html(createElement(OfficeView, { data: base, drafts: [] }));
    for (const z of ['CMO', 'CRO', 'COO', 'CFO']) expect(h).toContain(`data-testid="zone-${z}"`);
    expect(h).toContain('Brak danych o agentach w tym dziale.');
    expect(h).toContain('data-testid="om-desk"');
    expect(h).toContain('Otwórz panel agenta');
    expect(html(createElement(OfficeView, { data: undefined, drafts: [] }))).toContain('nie ma jeszcze agentów');
  });
  it('raport: pusty stan i dane', () => {
    expect(html(createElement(ReportView, { data: undefined }))).toContain('nie został jeszcze wygenerowany');
    const h = html(createElement(ReportView, { data: { ...base, morning_report: { date: '2026-12-09', text: 'Wszystko gra' } } }));
    expect(h).toContain('Wszystko gra');
  });
  it('onboarding pokazuje postęp', () => {
    expect(html(createElement(Onboarding, { data: base }))).toContain('Zrobione: 2 z 4');
  });
});

describe('normalizacja AI HR', () => {
  it('obsługuje kształt rzeczywisty i uproszczony', () => {
    const d = normalizeDrafts({
      drafts: [
        { id: '1', status: 'draft', content: { jobCard: { title: 'Rola A', department: 'Marketing' }, persona: { id: 'p', name: 'Pers' }, manifest: { tools: ['t1'] } } },
        { id: '2', roleName: 'Rola B', department: 'Finanse', status: 'zatrudniony', persona: 'Pers B', accreditations: 'a, b' },
      ],
    });
    expect(d[0]).toMatchObject({ title: 'Rola A', status: 'draft', personaName: 'Pers', accreditations: ['t1'] });
    expect(d[1]).toMatchObject({ title: 'Rola B', status: 'hired', accreditations: ['a', 'b'] });
    expect(normalizeDrafts(null)).toEqual([]);
    expect(normalizePersonas({ personas: [{ id: 'x', name: 'N', autonomyLevel: 2 }] })[0]?.autonomy).toBe('L2');
  });
});

import { genderFromName, identityOf, portraitFor, displayNameFor } from '../src/ui/agent-identity.js';
import { POOL_FEMALE, POOL_MALE } from '../src/ui/avatar-pool.gen.js';
import { intentLabel } from '../src/ui/labels.js';

describe('tożsamość agenta (1000 portretów)', () => {
  it('pula ma 500 K i 500 M, bez duplikatów', () => {
    expect(POOL_FEMALE.length + POOL_MALE.length).toBe(1000);
    expect(new Set([...POOL_FEMALE, ...POOL_MALE]).size).toBe(1000);
  });
  it('przypisanie stabilne i zgodne z płcią z imienia', () => {
    expect(portraitFor('x')).toEqual(portraitFor('x'));
    expect(genderFromName('Anna Nowak')).toBe('K');
    expect(genderFromName('Piotr')).toBe('M');
    expect(POOL_FEMALE).toContain(identityOf('id-1', { name: 'Agnieszka' }).n);
    expect(POOL_MALE).toContain(identityOf('id-2', { name: 'Tomasz' }).n);
  });
  it('rozkład po id wykorzystuje szeroki zakres puli', () => {
    const used = new Set(Array.from({ length: 3000 }, (_, i) => portraitFor(`agent-${i}`).n));
    expect(used.size).toBeGreaterThan(900);
  });
  it('imię: jawne zostaje, kod/UUID zastępowany imieniem', () => {
    expect(displayNameFor('id', 'Marta Zielińska')).toBe('Marta Zielińska');
    expect(displayNameFor('3fa2bc01-aaaa', 'Agent 3fa2bc01')).not.toMatch(/Agent|3fa2/);
  });
});

describe('etykiety intent', () => {
  it('znane kody mają polskie nazwy, nieznane są czytelne', () => {
    expect(intentLabel('intent.payment.prepare')).toBe('Przygotowanie płatności');
    expect(intentLabel('intent.nieznana.akcja')).toBe('Nieznana akcja');
    expect(intentLabel('')).toBe('Pozycja do decyzji');
    expect(intentLabel('intent.x.y')).not.toContain('intent');
  });
});
