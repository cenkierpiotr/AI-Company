import type { Persona } from './persona-catalog.js';

// Wyszukiwanie i dobor persony do roli. Czysta funkcja, deterministyczna (remis rozstrzyga autonomia i id).
const FOLD: Record<string, string> = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };
const STOP = new Set(['i', 'w', 'z', 'na', 'do', 'ds', 'o', 'od', 'po', 'za', 'dla', 'lub', 'oraz', 'sie', 'to', 'ze', 'a']);

export const tokenize = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/[ąćęłńóśźż]/g, (c) => FOLD[c] ?? c)
    .split(/[^a-z0-9]+/)
    // Prosty rdzen: odciecie do 5 znakow zbliza odmiany polskich slow (zakupow/zakupy, ofert/oferty).
    .filter((t) => t.length >= 3 && !STOP.has(t))
    .map((t) => t.slice(0, 5));

export interface PersonaQuery {
  text?: string;
  department?: string;
  tone?: Persona['tone'];
  maxAutonomy?: number;
  limit?: number;
}

export interface PersonaHit {
  persona: Persona;
  score: number;
}

const personaTokens = (p: Persona): { title: Set<string>; comps: Set<string> } => ({
  title: new Set(tokenize(`${p.jobTitle} ${p.department}`)),
  comps: new Set(tokenize(p.competencies.join(' '))),
});

export function searchPersonas(catalog: readonly Persona[], q: PersonaQuery): PersonaHit[] {
  const qt = [...new Set(tokenize(q.text ?? ''))];
  const hits: PersonaHit[] = [];
  for (const p of catalog) {
    if (q.department && p.department !== q.department) continue;
    if (q.tone && p.tone !== q.tone) continue;
    if (q.maxAutonomy !== undefined && p.autonomyLevel > q.maxAutonomy) continue;
    const t = personaTokens(p);
    let score = 0;
    for (const w of qt) {
      if (t.title.has(w)) score += 3;
      else if (t.comps.has(w)) score += 1;
    }
    if (qt.length > 0 && score === 0) continue;
    hits.push({ persona: p, score });
  }
  hits.sort((a, b) => b.score - a.score || a.persona.autonomyLevel - b.persona.autonomyLevel || a.persona.id.localeCompare(b.persona.id));
  return hits.slice(0, Math.max(1, Math.min(q.limit ?? 10, 50)));
}

/** Dobor persony do roli: najlepszy wynik + alternatywy. Przy remisie wygrywa nizsza autonomia (bezpieczniejszy start). */
export function matchPersona(catalog: readonly Persona[], q: Omit<PersonaQuery, 'limit'>, alternatives = 3): { best: PersonaHit | undefined; alternatives: PersonaHit[] } {
  const hits = searchPersonas(catalog, { ...q, limit: alternatives + 1 });
  return { best: hits[0], alternatives: hits.slice(1) };
}
