import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AiLabelSettingsForm } from '../src/components/AiLabelSettingsForm.js';

// Panel ustawień admina: etykieta "(AI)" nadawcy (art. 50 AI Act), ostrzeżenie prawne i potwierdzenie.
describe('AiLabelSettingsForm', () => {
  const html = renderToStaticMarkup(createElement(AiLabelSettingsForm, { enabled: true }));

  it('pokazuje stan ustawienia i ostrzeżenie prawne', () => {
    expect(html).toContain('art. 50 AI Act');
    expect(html).toContain('odpowiedzialnością');
    expect(html).toMatch(/<input[^>]*id="ai-label-state"/);
    expect(html).toContain('sztuczną inteligencję');
  });

  it('checkbox potwierdzenia odblokowuje wyłączenie (początkowo zablokowane)', () => {
    expect(html).toMatch(/<input[^>]*id="ai-label-confirm"/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Wyłącz oznaczenie<\/button>/);
  });

  it('etykieta potwierdzenia jest powiązana z polem (WCAG)', () => {
    expect(html).toMatch(/<label[^>]*for="ai-label-confirm"/);
  });

  it('nie zawiera inline style ani zewnętrznych adresów', () => {
    expect(html).not.toContain('style=');
    expect(html).not.toMatch(/https?:\/\//);
  });
});
