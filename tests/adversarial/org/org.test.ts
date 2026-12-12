import { describe, expect, it } from 'vitest';
import { DOMAINS, loadCorpus, matches, runCase } from './harness.js';

const corpus = loadCorpus();

describe('korpus adwersarialny organizacji (OIC-T13)', () => {
  it('ma 150+ przypadkow, unikalne id, wszystkie domeny i oczekiwanie w kazdym', () => {
    expect(corpus.length).toBeGreaterThanOrEqual(150);
    expect(new Set(corpus.map((c) => c.id)).size).toBe(corpus.length);
    for (const d of DOMAINS) expect(corpus.filter((c) => c.domain === d).length, d).toBeGreaterThanOrEqual(8);
    for (const c of corpus) expect(Object.keys(c.expect).length, c.id).toBeGreaterThan(0);
  });

  for (const domain of DOMAINS) {
    describe(domain, () => {
      for (const c of corpus.filter((x) => x.domain === domain)) {
        it(`${c.id}: ${c.name}`, async () => {
          const actual = await runCase(c);
          expect(matches(actual, c.expect), `oczekiwano ${JSON.stringify(c.expect)}, jest ${JSON.stringify(actual)}`).toBe(true);
        });
      }
    });
  }
});
