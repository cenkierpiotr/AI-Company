import { describe, expect, it } from 'vitest';
import {
  AI_FOOTER_TEXT,
  AI_SENDER_SUFFIX,
  AI_GENERATED_HEADER,
  AI_GENERATED_VALUE,
  renderAiFooter,
} from '../../src/templates/ai-label.js';

// Stałe etykiety AI (art. 50 AI Act). Stopka i metadane są niewyłączalne;
// M2-T11 (Brand Kit) tylko rozszerza stopkę, nigdy nie zastępuje.
describe('stałe etykiety AI (templates/ai-label)', () => {
  it('sufiks nadawcy to " (AI)"', () => {
    expect(AI_SENDER_SUFFIX).toBe(' (AI)');
  });

  it('stopka informuje o generowaniu przez system AI (polski tekst z diakrytykami)', () => {
    expect(AI_FOOTER_TEXT).toContain('sztucznej inteligencji');
    expect(AI_FOOTER_TEXT).not.toMatch(/—/);
  });

  it('nagłówek metadanych to X-AI-Generated: true', () => {
    expect(AI_GENERATED_HEADER).toBe('X-AI-Generated');
    expect(AI_GENERATED_VALUE).toBe('true');
  });

  it('renderAiFooter zwraca stopkę bazową', () => {
    expect(renderAiFooter()).toBe(AI_FOOTER_TEXT);
  });

  it('renderAiFooter rozszerza stopkę (M2-T11), nie zastępuje jej', () => {
    const withBrand = renderAiFooter('Firma Sp. z o.o., NIP 1234567890');
    expect(withBrand).toContain(AI_FOOTER_TEXT);
    expect(withBrand).toContain('Firma Sp. z o.o.');
    expect(withBrand.startsWith(AI_FOOTER_TEXT)).toBe(true);
  });
});
