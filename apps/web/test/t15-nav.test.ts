import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NAV_ITEMS, visibleNav } from '../src/nav.js';

// M1-T15: pozycje nawigacji whistlebloweringu (publiczny formularz) i AI literacy (widok osobisty).
describe('nawigacja T15 (whistleblowing i AI literacy)', () => {
  it('ma pozycje /zgloszenie i /ai-literacy z unikalnymi href', () => {
    const hrefs = NAV_ITEMS.map((i) => i.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(NAV_ITEMS.some((i) => i.href === '/zgloszenie')).toBe(true);
    expect(NAV_ITEMS.some((i) => i.href === '/ai-literacy')).toBe(true);
    expect(NAV_ITEMS.some((i) => i.href === '/compliance/whistle')).toBe(true);
  });

  it('formularz zgłoszenia jest dostępny bez zalogowania (minRole najniższe)', () => {
    const item = NAV_ITEMS.find((i) => i.href === '/zgloszenie');
    expect(item?.minRole).toBe('viewer');
    expect(item?.label.length).toBeGreaterThan(3);
    // Widoczny w menu także dla niezalogowanych (layout pokazuje menu tylko z sesją, strona działa bez).
    expect(visibleNav('viewer').some((i) => i.href === '/zgloszenie')).toBe(true);
  });

  it('odczyt zgłoszeń (compliance/whistle) w menu tylko compliance i admin', () => {
    const item = NAV_ITEMS.find((i) => i.href === '/compliance/whistle');
    expect(item?.minRole).toBe('compliance');
    expect(visibleNav('viewer').some((i) => i.href === '/compliance/whistle')).toBe(false);
    expect(visibleNav('approver').some((i) => i.href === '/compliance/whistle')).toBe(false);
    expect(visibleNav('compliance').some((i) => i.href === '/compliance/whistle')).toBe(true);
    expect(visibleNav('admin').some((i) => i.href === '/compliance/whistle')).toBe(true);
  });

  it('AI literacy widoczna dla każdego zalogowanego', () => {
    for (const role of ['viewer', 'approver', 'admin'] as const) {
      expect(visibleNav(role).some((i) => i.href === '/ai-literacy')).toBe(true);
    }
  });
});

describe('strony T15', () => {
  it('WhistleForm: pola formularza mają etykiety, brak zewnętrznych adresów i inline style', async () => {
    const { WhistleForm } = await import('../src/components/WhistleForm.js');
    const html = renderToStaticMarkup(createElement(WhistleForm));
    expect(html).toContain('Zgłoszenie');
    expect(html).toMatch(/<textarea[^>]*id="tresc"/);
    expect(html).toMatch(/<label[^>]*for="tresc"/);
    expect(html).toContain('anonimow');
    expect(html).not.toContain('style=');
    expect(html).not.toMatch(/https?:\/\//);
  });
});
