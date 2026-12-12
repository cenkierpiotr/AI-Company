// Etykieta tresci generowanej przez AI poza poczta i PDF (art. 50 AI Act): odpowiedzi API, webhooki,
// eksporty. Znacznik jest niewylaczalny: metadane dopisuje kazda sciezka wyjscia z trescia AI.
export const AI_CONTENT_LABEL_CODE = 'ai_generated';
export const AI_CONTENT_LABEL_TEXT = 'Treść wygenerowana przez system AI';

export interface AiContentLabel {
  ai_generated: true;
  ai_label: string;
}

export function labelAiContent<T extends object>(body: T): T & AiContentLabel {
  return { ...body, ai_generated: true, ai_label: AI_CONTENT_LABEL_TEXT };
}

/** Naglowki HTTP dla odpowiedzi z trescia AI (tekst zakodowany, bezpieczny dla naglowka). */
export function aiContentHeaders(): Record<string, string> {
  return { 'x-ai-generated': 'true', 'x-ai-label': encodeURIComponent(AI_CONTENT_LABEL_TEXT) };
}
