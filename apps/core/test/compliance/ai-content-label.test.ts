import { describe, expect, it } from 'vitest';
import { aiContentHeaders, AI_CONTENT_LABEL_TEXT, labelAiContent } from '../../src/compliance/ai-content-label.js';

describe('etykieta AI poza poczta i PDF', () => {
  it('labelAiContent dopisuje znacznik i nie gubi pol', () => {
    const out = labelAiContent({ a: 1 });
    expect(out).toEqual({ a: 1, ai_generated: true, ai_label: AI_CONTENT_LABEL_TEXT });
  });
  it('naglowki HTTP: x-ai-generated i zakodowany tekst', () => {
    const h = aiContentHeaders();
    expect(h['x-ai-generated']).toBe('true');
    expect(decodeURIComponent(h['x-ai-label'] ?? '')).toBe(AI_CONTENT_LABEL_TEXT);
  });
});
