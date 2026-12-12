import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STYLE_SIMILARITY_THRESHOLD,
  StyleProfileSchema,
  checkStyleUniqueness,
  styleSimilarity,
  type StyleProfile,
} from '../src/identity/style.js';

const ania: StyleProfile = {
  roleCode: 'finance_analyst',
  tone: 'formal',
  traits: ['precyzyjna', 'ostrozna', 'rzeczowa'],
  phrases: ['zgodnie z ustaleniami', 'do weryfikacji'],
  formality: 0.9,
  avgSentenceWords: 22,
};
const bartek: StyleProfile = {
  roleCode: 'sales_rep',
  tone: 'warm',
  traits: ['energiczny', 'otwarty', 'zartobliwy'],
  phrases: ['swietna wiadomosc', 'chetnie pomozemy'],
  formality: 0.3,
  avgSentenceWords: 11,
};

describe('styleSimilarity', () => {
  it('zwraca wartosc 0-1: identyczne = 1, rozne bliskie 0', () => {
    expect(styleSimilarity(ania, ania)).toBe(1);
    const s = styleSimilarity(ania, bartek);
    expect(s).toBeGreaterThanOrEqual(0);
    expect(s).toBeLessThan(0.2);
  });

  it('jest symetryczna i rosnie z nakladaniem cech', () => {
    const close: StyleProfile = { ...ania, traits: ['precyzyjna', 'ostrozna', 'dokladna'], formality: 0.85 };
    expect(styleSimilarity(ania, close)).toBe(styleSimilarity(close, ania));
    expect(styleSimilarity(ania, close)).toBeGreaterThan(styleSimilarity(ania, bartek));
  });

  it('ignoruje wielkosc liter i biale znaki w cechach', () => {
    const noisy: StyleProfile = { ...ania, traits: [' Precyzyjna ', 'OSTROZNA', 'rzeczowa'] };
    expect(styleSimilarity(ania, noisy)).toBe(1);
  });
});

describe('StyleProfileSchema', () => {
  it('odrzuca zbyt malo cech, zly ton i formalnosc poza 0-1', () => {
    expect(StyleProfileSchema.safeParse({ ...ania, traits: ['a1'] }).success).toBe(false);
    expect(StyleProfileSchema.safeParse({ ...ania, tone: 'sarkastyczny' }).success).toBe(false);
    expect(StyleProfileSchema.safeParse({ ...ania, formality: 1.5 }).success).toBe(false);
    expect(StyleProfileSchema.safeParse(ania).success).toBe(true);
  });
});

describe('checkStyleUniqueness', () => {
  const others = [{ identityId: 'id-b', style: bartek }];

  it('profil ponizej progu przechodzi', () => {
    expect(checkStyleUniqueness(ania, others, DEFAULT_STYLE_SIMILARITY_THRESHOLD)).toEqual([]);
  });

  it('profil powyzej progu jest odrzucany z identyfikatorem podobnego agenta', () => {
    const clone: StyleProfile = { ...bartek, roleCode: 'sales_rep_2' };
    const v = checkStyleUniqueness(clone, others, DEFAULT_STYLE_SIMILARITY_THRESHOLD);
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ identityId: 'id-b' });
    expect(v[0]!.similarity).toBeGreaterThan(DEFAULT_STYLE_SIMILARITY_THRESHOLD);
  });

  it('prog jest konfigurowalny', () => {
    const near: StyleProfile = { ...ania, traits: ['precyzyjna', 'ostrozna', 'dokladna'] };
    const other = [{ identityId: 'id-a', style: ania }];
    const sim = styleSimilarity(ania, near);
    expect(checkStyleUniqueness(near, other, sim + 0.01)).toEqual([]);
    expect(checkStyleUniqueness(near, other, sim - 0.01)).toHaveLength(1);
  });
});
