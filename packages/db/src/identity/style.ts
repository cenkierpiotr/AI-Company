// Prog odrzucenia: profil o podobienstwie stylu wiekszym niz prog do innego agenta nie zostaje zapisany.
export const DEFAULT_STYLE_SIMILARITY_THRESHOLD = 0.8;

export const TONES = ['formal', 'neutral', 'warm', 'concise', 'direct'] as const;

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

export interface StyleProfile {
  roleCode: string;
  tone: (typeof TONES)[number];
  traits: string[];
  phrases: string[];
  formality: number;
  avgSentenceWords: number;
}

const isList = (v: unknown, min: number, max: number): v is string[] =>
  Array.isArray(v) &&
  v.length >= min &&
  v.length <= max &&
  v.every((x) => typeof x === 'string' && x.trim().length >= 1 && x.trim().length <= 80);

// Walidacja zgodna z ograniczeniami CHECK w migracji 0061 (db nie zalezy od zod).
export const StyleProfileSchema = {
  safeParse(input: unknown): { success: true; data: StyleProfile } | { success: false; errors: string[] } {
    const o = (input ?? {}) as Record<string, unknown>;
    const errors: string[] = [];
    if (typeof o.roleCode !== 'string' || !/^[a-z0-9_]{2,48}$/.test(o.roleCode)) errors.push('roleCode');
    if (!(TONES as readonly unknown[]).includes(o.tone)) errors.push('tone');
    if (!isList(o.traits, 2, 8)) errors.push('traits');
    if (!isList(o.phrases, 1, 8)) errors.push('phrases');
    if (typeof o.formality !== 'number' || !(o.formality >= 0 && o.formality <= 1)) errors.push('formality');
    if (
      typeof o.avgSentenceWords !== 'number' ||
      !Number.isInteger(o.avgSentenceWords) ||
      o.avgSentenceWords < 1 ||
      o.avgSentenceWords > 80
    )
      errors.push('avgSentenceWords');
    return errors.length ? { success: false, errors } : { success: true, data: o as unknown as StyleProfile };
  },
};

function jaccard(a: string[], b: string[]): number {
  const sa = new Set(a.map(norm));
  const sb = new Set(b.map(norm));
  if (sa.size === 0 && sb.size === 0) return 0;
  let inter = 0;
  for (const x of sa) if (sb.has(x)) inter++;
  return inter / (sa.size + sb.size - inter);
}

// Miara podobienstwa stylu 0-1 (1 = identyczny). Wazona suma: cechy 0.35, zwroty 0.25, ton 0.2,
// formalnosc 0.1, dlugosc zdania 0.1. Rola nie wchodzi do miary (rozne role moga miec podobny styl).
export function styleSimilarity(a: StyleProfile, b: StyleProfile): number {
  const s =
    0.35 * jaccard(a.traits, b.traits) +
    0.25 * jaccard(a.phrases, b.phrases) +
    0.2 * (a.tone === b.tone ? 1 : 0) +
    0.1 * (1 - Math.abs(a.formality - b.formality)) +
    0.1 * (1 - Math.min(Math.abs(a.avgSentenceWords - b.avgSentenceWords) / 40, 1));
  return Math.min(1, Math.max(0, Math.round(s * 1e9) / 1e9));
}

export interface StyleViolation {
  identityId: string;
  similarity: number;
}

// Zwraca agentow, do ktorych kandydat jest podobny powyzej progu (pusta lista = styl unikalny).
export function checkStyleUniqueness(
  candidate: StyleProfile,
  others: { identityId: string; style: StyleProfile }[],
  threshold: number = DEFAULT_STYLE_SIMILARITY_THRESHOLD,
): StyleViolation[] {
  return others
    .map((o) => ({ identityId: o.identityId, similarity: styleSimilarity(candidate, o.style) }))
    .filter((v) => v.similarity > threshold)
    .sort((x, y) => y.similarity - x.similarity);
}
