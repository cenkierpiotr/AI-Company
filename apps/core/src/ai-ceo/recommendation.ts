// M6-T06: rekomendacje alokacji zasobow agentow. Wylacznie zasoby agentow, nigdy ludzie (zalacznik III pkt 4 AI Act).
// Rekomendacja bez zrodel jest odrzucana przy zapisie; nic nie wykonuje sie automatycznie.

export interface Recommendation {
  title: string;
  body: string;
  sources: string[];
  assumptions: string[];
}

export type ValidationResult = { ok: true; recommendation: Recommendation } | { ok: false; reason: 'no_sources' | 'no_assumptions' | 'people_topic' | 'empty' };

// Tematy dotyczace ludzi: zatrudnienie, wynagrodzenia, ocena osob, emocje.
const PEOPLE_TOPIC =
  /(zatrudni|zwolni|zwolnie|rekrutac|wynagrodzen|pensj|premi|podwy[zż]k|oce[nń]\w*\s+(pracownik|osob|zespo[lł])|emocj|nastr[oó]j|\bhire\b|\bfire\b|salary|layoff|performance review|employee rating)/i;

export function isPeopleTopic(text: string): boolean {
  return PEOPLE_TOPIC.test(text);
}

export function validateRecommendation(r: Recommendation): ValidationResult {
  if (r.title.trim() === '' || r.body.trim() === '') return { ok: false, reason: 'empty' };
  if (isPeopleTopic(`${r.title}\n${r.body}`)) return { ok: false, reason: 'people_topic' };
  if (r.sources.filter((s) => s.trim() !== '').length === 0) return { ok: false, reason: 'no_sources' };
  if (r.assumptions.filter((s) => s.trim() !== '').length === 0) return { ok: false, reason: 'no_assumptions' };
  return { ok: true, recommendation: r };
}

export type AskResult = { refused: true; message: string } | { refused: false };

// Zapytania o ludzi koncza sie odmowa, bez wywolania LLM.
export function screenRequest(query: string): AskResult {
  if (isPeopleTopic(query)) {
    return { refused: true, message: 'Odmowa: AI CEO obsluguje wylacznie zasoby agentow. Decyzje dotyczace ludzi nalezą do czlowieka.' };
  }
  return { refused: false };
}
