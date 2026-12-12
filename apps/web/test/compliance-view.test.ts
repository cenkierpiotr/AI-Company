import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CompliancePageView } from '../src/components/CompliancePageView.js';
import { NAV_ITEMS, visibleNav } from '../src/nav.js';

const systems = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Szkice korespondencji',
    version: 1,
    purpose: 'Szkice odpowiedzi na pisma',
    risk_class: 'minimal' as const,
    provider: 'gemini',
    updated_at: '2026-12-14T10:00:00.000Z',
  },
];

describe('CompliancePageView', () => {
  const html = renderToStaticMarkup(
    createElement(CompliancePageView, {
      systems,
      ropa: [],
      processors: [],
      errors: {},
    }),
  );

  it('renderuje tytuł, zakładki i tabelę systemów AI w języku polskim', () => {
    expect(html).toContain('Zgodność (compliance)');
    expect(html).toContain('Systemy AI');
    expect(html).toContain('Rejestr czynności (ROPA)');
    expect(html).toContain('Dostawcy (umowy powierzenia)');
    expect(html).toContain('Szkice korespondencji');
    expect(html).toContain('Minimalne');
  });

  it('eksport ROPA ma link do pliku CSV (bez skryptu inline)', () => {
    expect(html).toContain('href="/api/v1/compliance/ropa.csv"');
    expect(html).toContain('Eksport ROPA do CSV');
    expect(html).not.toContain('style=');
    expect(html).not.toContain('<script');
  });

  it('tabela ma nagłówki powiązane z zakresem (th scope) i brak PII w widoku', () => {
    expect(html).toMatch(/<th scope="col"[^>]*>Nazwa<\/th>/);
    expect(html).not.toMatch(/pesel|nip\s*:/i);
  });

  it('puste listy pokazują komunikat o braku wpisów', () => {
    expect(html).toContain('Brak wpisów w rejestrze ROPA');
    expect(html).toContain('Brak zdefiniowanych dostawców');
  });
});

describe('nawigacja compliance', () => {
  it('pozycja admina widoczna tylko dla admina', () => {
    const item = NAV_ITEMS.find((i) => i.href === '/admin/compliance');
    expect(item?.label).toBe('Zgodność');
    expect(item?.minRole).toBe('admin');
    expect(visibleNav('admin').some((i) => i.href === '/admin/compliance')).toBe(true);
    expect(visibleNav('viewer').some((i) => i.href === '/admin/compliance')).toBe(false);
    expect(visibleNav('approver').some((i) => i.href === '/admin/compliance')).toBe(false);
  });
});
